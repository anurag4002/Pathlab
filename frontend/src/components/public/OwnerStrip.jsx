import React from 'react';
import { MapPin, Navigation, Phone } from 'lucide-react';
import './OwnerStrip.css';

// Owner's introduction at the very top of the landing page. It scrolls away
// with the page; the site header below it then stays pinned as usual.
const CHAMBER_MAP = 'https://share.google/U6nJVcSGOPTsuaoNI';
const VENTURE_MAP = 'https://maps.app.goo.gl/Ds2coXHspzj1kb4T8';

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
          <div className="owner-strip-contact">
            <a className="owner-strip-phone" href="tel:+917703021000" aria-label="Call Adv. Shivam Mishra on 7703021000">Mob: 7703021000</a>
            {/* Phones only: chamber link sits beside the number to keep the strip short. */}
            <a className="owner-strip-location owner-strip-location-inline" href={CHAMBER_MAP} target="_blank" rel="noopener noreferrer" aria-label="Open Adv. Shivam Mishra's chamber location in Google Maps">
              <MapPin size={14} aria-hidden="true" />
              <span>Chamber location</span>
            </a>
          </div>
        </div>
        {/* Right side on wide screens; stacked full-width rows on phones. */}
        <div className="owner-strip-side">
          <a className="owner-strip-location owner-strip-location-side" href={CHAMBER_MAP} target="_blank" rel="noopener noreferrer" aria-label="Open Adv. Shivam Mishra's chamber location in Google Maps">
            <MapPin size={18} aria-hidden="true" />
            <span>Chamber location</span>
          </a>
          <div className="owner-strip-venture">
            <p className="owner-strip-venture-name"><span className="owner-strip-venture-label">Other venture</span> KINGS CLUB, RESTAURANT AND GUEST HOUSE</p>
            <div className="owner-strip-venture-actions">
              <a href="tel:+918887945174" aria-label="Call Kings Club, Restaurant and Guest House on 8887945174"><Phone size={14} aria-hidden="true" /> 8887945174</a>
              <a href={VENTURE_MAP} target="_blank" rel="noopener noreferrer" aria-label="Directions to Kings Club, Restaurant and Guest House in Google Maps"><Navigation size={14} aria-hidden="true" /> Directions</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
