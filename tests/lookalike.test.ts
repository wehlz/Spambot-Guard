import { describe, expect, it } from 'vitest';
import { detectLookalikeDomain } from '../src/core';

describe('lookalike domains', () => {
  it.each(['paypal.co.uk', 'paypal.de', 'www.paypal.com.au', 'paypal-community.com', 'discord.new', 'cdn.discordapp.net', 'binance.us'])(
    'official site is clean: %s',
    (host) => expect(detectLookalikeDomain(`see ${host} for details`)).toBeNull(),
  );

  it.each(['paypal.tk', 'paypal-secure.com', 'paypa1.com', 'dlscord.gift', 'discord.gifts', 'steamcommunity.ru', 'paypal.co.uk.verify-account.ru'])(
    'spoof is caught: %s',
    (host) => expect(detectLookalikeDomain(`login at ${host} now`)).toBe(host),
  );
});
