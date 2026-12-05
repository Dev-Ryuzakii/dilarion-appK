import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMeetingLink, parseGuestInviteLink, splitLinks, meetingLinkFor, buildMeetingIcs } from '../src/services/linkParse.ts';

test('meeting links resolve to their join code', () => {
  assert.equal(parseMeetingLink('https://web.dilarion.xyz/meet/AB12CD34'), 'AB12CD34');
  assert.equal(parseMeetingLink('https://dilarion.xyz/meet/AB12CD34/'), 'AB12CD34');
  assert.equal(parseMeetingLink('https://www.dilarion.xyz/meet/AB12CD34?x=1'), 'AB12CD34');
  assert.equal(parseMeetingLink('dilarion://meet/AB12CD34'), 'AB12CD34');
  assert.equal(parseMeetingLink('https://web-dilarion.eibstratoc.com/meet/AB12CD34'), 'AB12CD34');
});

test('guest invite links from the production web app are ours', () => {
  const tok = 'ye0FoU2UT0UQAQgjO2dn56nfF8lpmZE8';
  assert.equal(parseGuestInviteLink(`https://web-dilarion.eibstratoc.com/guest-invite/${tok}`), tok);
  assert.equal(parseGuestInviteLink(`https://web.dilarion.xyz/guest-invite/${tok}`), tok);
  assert.equal(parseGuestInviteLink(`https://example.com/guest-invite/${tok}`), null);
});

test('other links are not meeting links', () => {
  assert.equal(parseMeetingLink('https://evil.example/meet/AB12CD34'), null);
  assert.equal(parseMeetingLink('https://dilarion.xyz.evil.example/meet/AB12CD34'), null);
  assert.equal(parseMeetingLink('https://web.dilarion.xyz/privacy'), null);
  assert.equal(parseMeetingLink('javascript:alert(1)'), null);
  assert.equal(parseMeetingLink('not a url'), null);
});

test('meetingLinkFor prefers the server link', () => {
  assert.equal(meetingLinkFor('AB12'), 'https://web-dilarion.eibstratoc.com/meet/AB12');
  assert.equal(meetingLinkFor('AB12', 'https://x.dilarion.xyz/meet/AB12'), 'https://x.dilarion.xyz/meet/AB12');
});

test('splitLinks finds links and leaves sentence punctuation outside', () => {
  const parts = splitLinks('Join here: https://web.dilarion.xyz/meet/AB12CD34. Thanks!');
  assert.deepEqual(parts, [
    { text: 'Join here: ' },
    { text: 'https://web.dilarion.xyz/meet/AB12CD34', href: 'https://web.dilarion.xyz/meet/AB12CD34' },
    { text: '. Thanks!' },
  ]);
  const www = splitLinks('see www.example.com, ok');
  assert.equal(www[1].href, 'https://www.example.com');
  const wiki = splitLinks('(https://en.wikipedia.org/wiki/Foo_(bar))');
  assert.equal(wiki[1].text, 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('splitLinks never links javascript: or file: text', () => {
  for (const t of ['javascript:alert(1)', 'file:///etc/passwd', 'plain words']) {
    assert.ok(splitLinks(t).every(p => !p.href), t);
  }
});

test('ics carries the link and the right times', () => {
  const ics = buildMeetingIcs({
    joinCode: 'AB12', title: 'Ops, weekly', startIso: '2026-12-02T09:00:00.000Z', durationMinutes: 30,
    url: 'https://web.dilarion.xyz/meet/AB12',
  });
  assert.match(ics, /DTSTART:20261202T090000Z/);
  assert.match(ics, /DTEND:20261202T093000Z/);
  assert.match(ics, /SUMMARY:Ops\\, weekly/);
  assert.match(ics, /URL:https:\/\/web\.dilarion\.xyz\/meet\/AB12/);
});
