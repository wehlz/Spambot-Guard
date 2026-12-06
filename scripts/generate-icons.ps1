# Generates extension icons from the source logo.
#
# Pipeline:
#   1. Flood-fill the solid background from the image edges to transparent
#      (interior dark areas enclosed by the gear ring are untouched).
#   2. Detect the emblem band (largest contiguous run of opaque rows) so the
#      wordmark below the emblem is excluded — text is unreadable at 16px.
#   3. Crop to the emblem, pad to a centered square, and resize to each
#      target size with high-quality bicubic interpolation.
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts\generate-icons.ps1

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$srcLogo = Join-Path $projectRoot 'assets\spambot-guard-logo.png'
$outDir = Join-Path $projectRoot 'public\icons'

if (-not (Test-Path -LiteralPath $srcLogo)) { throw "Source logo not found: $srcLogo" }
New-Item -ItemType Directory -Path $outDir -Force | Out-Null

$csharp = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class IconGen
{
    public static string Generate(string srcPath, string outDir, int[] sizes)
    {
        Bitmap loaded = new Bitmap(srcPath);
        int w = loaded.Width, h = loaded.Height;

        Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp)) { g.DrawImage(loaded, 0, 0, w, h); }
        loaded.Dispose();

        BitmapData data = bmp.LockBits(new Rectangle(0, 0, w, h),
            ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        int[] px = new int[w * h];
        Marshal.Copy(data.Scan0, px, 0, px.Length);

        // Background reference color: average of the four corners.
        int[] corners = { px[0], px[w - 1], px[(h - 1) * w], px[h * w - 1] };
        int bgR = 0, bgG = 0, bgB = 0;
        foreach (int c in corners) { bgR += (c >> 16) & 0xFF; bgG += (c >> 8) & 0xFF; bgB += c & 0xFF; }
        bgR /= 4; bgG /= 4; bgB /= 4;
        const int tol = 48;

        bool[] isBg = new bool[w * h];
        Queue<int> queue = new Queue<int>();

        Action<int> seed = i =>
        {
            if (isBg[i]) return;
            int c = px[i];
            int dr = Math.Abs(((c >> 16) & 0xFF) - bgR);
            int dg = Math.Abs(((c >> 8) & 0xFF) - bgG);
            int db = Math.Abs((c & 0xFF) - bgB);
            if (dr <= tol && dg <= tol && db <= tol) { isBg[i] = true; queue.Enqueue(i); }
        };

        for (int x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
        for (int y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }

        while (queue.Count > 0)
        {
            int i = queue.Dequeue();
            int x = i % w, y = i / w;
            if (x > 0) seed(i - 1);
            if (x < w - 1) seed(i + 1);
            if (y > 0) seed(i - w);
            if (y < h - 1) seed(i + w);
        }

        int[] original = (int[])px.Clone();
        for (int i = 0; i < px.Length; i++) if (isBg[i]) px[i] = 0;

        // Row occupancy → find contiguous opaque bands, keep the tallest
        // (the emblem); the wordmark forms a separate shorter band below.
        bool[] rowHas = new bool[h];
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++)
                if (px[y * w + x] != 0) { rowHas[y] = true; break; }

        int bestTop = 0, bestBottom = -1, curTop = -1;
        for (int y = 0; y <= h; y++)
        {
            bool has = y < h && rowHas[y];
            if (has && curTop < 0) curTop = y;
            if (!has && curTop >= 0)
            {
                if ((y - 1) - curTop > bestBottom - bestTop) { bestTop = curTop; bestBottom = y - 1; }
                curTop = -1;
            }
        }
        if (bestBottom < 0) throw new Exception("No opaque pixels found after background removal");

        int minX = w, maxX = -1;
        for (int y = bestTop; y <= bestBottom; y++)
            for (int x = 0; x < w; x++)
                if (px[y * w + x] != 0) { if (x < minX) minX = x; if (x > maxX) maxX = x; }

        // The gear ring has notch cutouts connecting the outer background to
        // the dark disc inside the ring, so the flood fill leaks into the
        // emblem's interior. Measure the ring's inner radius along 16 rays
        // from the emblem center and restore the original color for any
        // hollowed pixel inside that disc — transparency stays outside only.
        double cx = (minX + maxX) / 2.0;
        double cy = (bestTop + bestBottom) / 2.0;
        double rMax = Math.Max(maxX - minX, bestBottom - bestTop) / 2.0 + 10;
        List<double> innerStarts = new List<double>();
        for (int a = 0; a < 16; a++)
        {
            double ang = a * Math.PI / 8.0;
            double dx = Math.Cos(ang), dy = Math.Sin(ang);
            double outerRunStart = -1; bool inRun = false;
            for (double r = 0; r <= rMax; r += 1.0)
            {
                int xx = (int)Math.Round(cx + dx * r), yy = (int)Math.Round(cy + dy * r);
                bool opaque = xx >= 0 && xx < w && yy >= 0 && yy < h && px[yy * w + xx] != 0;
                if (opaque && !inRun) { inRun = true; outerRunStart = r; }
                else if (!opaque && inRun) { inRun = false; }
            }
            if (outerRunStart > 0) innerStarts.Add(outerRunStart);
        }
        if (innerStarts.Count > 0)
        {
            innerStarts.Sort();
            double rInner = innerStarts[innerStarts.Count / 2] - 2;
            double r2 = rInner * rInner;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    int i = y * w + x;
                    if (px[i] == 0 && (x - cx) * (x - cx) + (y - cy) * (y - cy) < r2)
                        px[i] = original[i];
                }
        }

        // Hole fill: transparent pockets no longer connected to the image
        // border (e.g. the helmet dome interior above the disc) are enclosed
        // parts of the artwork — restore their original color.
        bool[] outside = new bool[w * h];
        Queue<int> q2 = new Queue<int>();
        Action<int> seedOutside = i =>
        {
            if (!outside[i] && px[i] == 0) { outside[i] = true; q2.Enqueue(i); }
        };
        for (int x = 0; x < w; x++) { seedOutside(x); seedOutside((h - 1) * w + x); }
        for (int y = 0; y < h; y++) { seedOutside(y * w); seedOutside(y * w + w - 1); }
        while (q2.Count > 0)
        {
            int i = q2.Dequeue();
            int x = i % w, y = i / w;
            if (x > 0) seedOutside(i - 1);
            if (x < w - 1) seedOutside(i + 1);
            if (y > 0) seedOutside(i - w);
            if (y < h - 1) seedOutside(i + w);
        }
        for (int i = 0; i < px.Length; i++)
            if (px[i] == 0 && !outside[i]) px[i] = original[i];

        Marshal.Copy(px, 0, data.Scan0, px.Length);
        bmp.UnlockBits(data);

        // Crop with 3% padding, then center on a square transparent canvas.
        int cw = maxX - minX + 1, ch = bestBottom - bestTop + 1;
        int pad = (int)(Math.Max(cw, ch) * 0.03);
        Rectangle crop = Rectangle.Intersect(new Rectangle(0, 0, w, h),
            new Rectangle(minX - pad, bestTop - pad, cw + 2 * pad, ch + 2 * pad));
        Bitmap emblem = bmp.Clone(crop, PixelFormat.Format32bppArgb);
        bmp.Dispose();

        int side = Math.Max(emblem.Width, emblem.Height);
        Bitmap square = new Bitmap(side, side, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(square))
        {
            g.DrawImage(emblem, (side - emblem.Width) / 2, (side - emblem.Height) / 2,
                emblem.Width, emblem.Height);
        }
        emblem.Dispose();

        var report = new System.Text.StringBuilder();
        report.AppendLine(string.Format("Emblem crop: {0}x{1} at ({2},{3}); square canvas {4}px",
            crop.Width, crop.Height, crop.X, crop.Y, side));

        foreach (int s in sizes)
        {
            Bitmap icon = new Bitmap(s, s, PixelFormat.Format32bppArgb);
            using (Graphics g = Graphics.FromImage(icon))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.DrawImage(square, new Rectangle(0, 0, s, s));
            }
            string path = System.IO.Path.Combine(outDir, "icon-" + s + ".png");
            icon.Save(path, ImageFormat.Png);
            icon.Dispose();
            report.AppendLine(string.Format("Wrote {0} ({1}x{1})", path, s));
        }
        square.Dispose();
        return report.ToString();
    }
}
'@

Add-Type -TypeDefinition $csharp -ReferencedAssemblies System.Drawing

# Manifest sizes ship in the extension (public/icons); the 512 px version is a
# store-listing source only, so it goes to assets/ and stays out of the bundle.
$result = [IconGen]::Generate($srcLogo, $outDir, @(16, 32, 48, 128))
Write-Output $result
$result = [IconGen]::Generate($srcLogo, (Join-Path $projectRoot 'assets'), @(512))
Write-Output $result
