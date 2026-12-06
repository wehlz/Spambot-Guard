/**
 * Bundled, auditable source-context list. Two FACTUAL categories only:
 *
 *  - state-media: outlets owned, funded and editorially controlled by a
 *    national government (ownership is public record).
 *  - satire: publications that describe themselves as satire.
 *
 * These labels are neutral context, NOT risk signals: they never change a
 * trust score, and they say nothing about whether any post is true. Matching
 * is exact (domain or handle), so "rt_com_fan" is never labelled.
 *
 * To change an entry, open a PR with a public source for the ownership or
 * self-description. Handles are lowercase, without "@".
 */
export type SourceKind = 'state-media' | 'satire';

export interface SourceEntry {
  kind: SourceKind;
  name: string;
  /** Country whose government controls the outlet (state-media only). */
  country?: string;
  /** Registrable domains (subdomains match too). */
  domains: string[];
  /** Official account handles, lowercase, no "@". */
  handles: string[];
}

export const SOURCE_CONTEXT: SourceEntry[] = [
  // State-controlled media
  { kind: 'state-media', name: 'RT', country: 'Russia', domains: ['rt.com'], handles: ['rt_com'] },
  { kind: 'state-media', name: 'Sputnik', country: 'Russia', domains: ['sputnikglobe.com', 'sputniknews.com'], handles: ['sputnikint'] },
  { kind: 'state-media', name: 'TASS', country: 'Russia', domains: ['tass.com', 'tass.ru'], handles: ['tassagency_en'] },
  { kind: 'state-media', name: 'Xinhua', country: 'China', domains: ['xinhuanet.com', 'news.cn'], handles: ['xhnews'] },
  { kind: 'state-media', name: 'Global Times', country: 'China', domains: ['globaltimes.cn'], handles: ['globaltimesnews'] },
  { kind: 'state-media', name: 'CGTN', country: 'China', domains: ['cgtn.com'], handles: ['cgtnofficial'] },
  { kind: 'state-media', name: 'China Daily', country: 'China', domains: ['chinadaily.com.cn'], handles: ['chinadaily'] },
  { kind: 'state-media', name: "People's Daily", country: 'China', domains: ['people.com.cn', 'people.cn'], handles: ['pdchina'] },
  { kind: 'state-media', name: 'Press TV', country: 'Iran', domains: ['presstv.ir'], handles: ['presstv'] },
  { kind: 'state-media', name: 'Tasnim News', country: 'Iran', domains: ['tasnimnews.com'], handles: ['tasnimnews_en'] },
  { kind: 'state-media', name: 'teleSUR', country: 'Venezuela', domains: ['telesurtv.net', 'telesurenglish.net'], handles: ['telesurenglish', 'telesurtv'] },
  { kind: 'state-media', name: 'KCNA', country: 'North Korea', domains: ['kcna.kp'], handles: [] },

  // Satire
  { kind: 'satire', name: 'The Onion', domains: ['theonion.com'], handles: ['theonion'] },
  { kind: 'satire', name: 'The Babylon Bee', domains: ['babylonbee.com'], handles: ['thebabylonbee'] },
  { kind: 'satire', name: 'ClickHole', domains: ['clickhole.com'], handles: ['clickhole'] },
  { kind: 'satire', name: 'NewsThump', domains: ['newsthump.com'], handles: ['newsthump'] },
  { kind: 'satire', name: 'Waterford Whispers News', domains: ['waterfordwhispersnews.com'], handles: [] },
  { kind: 'satire', name: 'Duffel Blog', domains: ['duffelblog.com'], handles: ['duffelblog'] },
  { kind: 'satire', name: 'The Beaverton', domains: ['thebeaverton.com'], handles: ['thebeaverton'] },
  { kind: 'satire', name: 'The Hard Times', domains: ['thehardtimes.net'], handles: [] },
  { kind: 'satire', name: 'Hard Drive', domains: ['hard-drive.net'], handles: [] },
];
