import { Fragment, type MouseEvent } from 'react';
import { openExternalUrl, openMeetingLink } from '../services/meetingLinks';
import { parseGuestInviteLink, parseMeetingLink, splitLinks } from '../services/linkParse';
import { openGuestInvite } from './OrgGuests';

// Message text with its links made clickable. A Dilarion meeting link opens
// the meeting lobby in the app; anything else opens in the browser. Only
// http(s) and bare www. links are linked, so a crafted "javascript:" or
// "file:" string stays plain text.

export default function LinkifiedText({ text, linkColor }: { text: string; linkColor?: string }) {
  if (!text || !/(https?:\/\/|www\.)/i.test(text)) return <>{text}</>;
  const parts = splitLinks(text);
  return (
    <>
      {parts.map((p, i) => {
        if (!p.href) return <Fragment key={i}>{p.text}</Fragment>;
        const href = p.href;
        const meetingCode = parseMeetingLink(href);
        const guestInvite = meetingCode ? null : parseGuestInviteLink(href);
        const onClick = (e: MouseEvent) => {
          e.preventDefault();
          // A tap on a link inside a tap-to-reveal bubble mustn't also toggle it.
          e.stopPropagation();
          if (meetingCode) openMeetingLink(meetingCode);
          else if (guestInvite) openGuestInvite(href);
          else openExternalUrl(href);
        };
        return (
          <a
            key={i}
            href={href}
            onClick={onClick}
            title={meetingCode ? 'Join this meeting' : guestInvite ? 'Join this organization as a guest' : href}
            rel="noopener noreferrer"
            style={{ color: linkColor ?? 'inherit', textDecoration: 'underline', textUnderlineOffset: 2, wordBreak: 'break-all', cursor: 'pointer' }}
          >{p.text}</a>
        );
      })}
    </>
  );
}
