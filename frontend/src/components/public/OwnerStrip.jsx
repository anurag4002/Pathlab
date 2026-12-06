import React from 'react';
import { MapPin } from 'lucide-react';
import './OwnerStrip.css';

// Owner's introduction at the very top of the landing page. It scrolls away
// with the page; the site header below it then stays pinned as usual.
const CHAMBER_MAP = 'https://share.google/U6nJVcSGOPTsuaoNI';

export default function OwnerStrip() {
  return (
    <section className="owner-strip" aria-label="Founder and Director">
      <div className="owner-strip-inner">
        <img className="owner-strip-photo" src="/owner-shivam-mishra.jpg" alt="Adv. Shivam Mishra" width="80" height="92" loading="eager" />
        <div className="owner-strip-text">
          <p className="owner-strip-name">Adv. Shivam Mishra</p>
          <p className="owner-strip-role">Founder &amp; Director</p>
          <p className="owner-strip-meta">Civil &amp; Taxation Advocate</p>
          <p className="owner-strip-meta">B.A, LLB, M.A (Psychology)</p>
          <a className="owner-strip-phone" href="tel:+917703021000" aria-label="Call Adv. Shivam Mishra on 7703021000">Mob: 7703021000</a>
        </div>
        {/* His chamber (office) on Google Maps; right side on wide screens, full row on phones. */}
        <a className="owner-strip-location" href={CHAMBER_MAP} target="_blank" rel="noopener noreferrer" aria-label="Open Adv. Shivam Mishra's chamber location in Google Maps">
          <MapPin size={18} aria-hidden="true" />
          <span>Chamber location</span>
        </a>
      </div>
    </section>
  );
}
