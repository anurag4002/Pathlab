import React from 'react';
import { ChevronDown, MapPin, Navigation, Phone } from 'lucide-react';
import './OwnerStrip.css';

// Owner's introduction at the very top of the landing page. It scrolls away
// with the page; the site header below it then stays pinned as usual.
// Wide screens show everything in one row. Phones show a slim bar with a
// "Details" button, so the lab's own header is not pushed far down.
const OWNER = 'Adv. Shivam Mishra';
const ROLE = 'Founder & Director';
const PROFESSION = 'Civil & Taxation Advocate';
const QUALIFICATIONS = 'B.A, LLB, M.A (Psychology)';
const OWNER_PHONE = '7703021000';
const CHAMBER_MAP = 'https://share.google/U6nJVcSGOPTsuaoNI';
const VENTURE = 'KINGS CLUB, RESTAURANT AND GUEST HOUSE';
const VENTURE_PHONE = '8887945174';
const VENTURE_MAP = 'https://maps.app.goo.gl/Ds2coXHspzj1kb4T8';

const Photo = ({ className, size }) => (
  <img className={className} src="/owner-shivam-mishra.png" alt={OWNER} width={size[0]} height={size[1]} loading="eager" />
);

export default function OwnerStrip() {
  return (
    <section className="owner-strip" aria-label={`${OWNER}, ${ROLE}`}>
      {/* Wide screens */}
      <div className="owner-strip-inner owner-strip-wide">
        <Photo className="owner-strip-photo" size={[118, 135]} />
        <div className="owner-strip-text">
          <p className="owner-strip-name">{OWNER}</p>
          <p className="owner-strip-role">{ROLE}</p>
          <p className="owner-strip-meta">{PROFESSION}</p>
          <p className="owner-strip-meta">{QUALIFICATIONS}</p>
          <a className="owner-strip-phone" href={`tel:+91${OWNER_PHONE}`} aria-label={`Call ${OWNER} on ${OWNER_PHONE}`}>Mob: {OWNER_PHONE}</a>
        </div>
        <div className="owner-strip-side">
          <a className="owner-strip-location" href={CHAMBER_MAP} target="_blank" rel="noopener noreferrer" aria-label={`Open ${OWNER}'s chamber location in Google Maps`}>
            <MapPin size={18} aria-hidden="true" />
            <span>Chamber location</span>
          </a>
          <div className="owner-strip-venture">
            <p className="owner-strip-venture-label">Other venture</p>
            <p className="owner-strip-venture-name">{VENTURE}</p>
            <div className="owner-strip-venture-actions">
              <a href={`tel:+91${VENTURE_PHONE}`} aria-label={`Call Kings Club, Restaurant and Guest House on ${VENTURE_PHONE}`}><Phone size={14} aria-hidden="true" /> {VENTURE_PHONE}</a>
              <a href={VENTURE_MAP} target="_blank" rel="noopener noreferrer" aria-label="Directions to Kings Club, Restaurant and Guest House in Google Maps"><Navigation size={14} aria-hidden="true" /> Directions</a>
            </div>
          </div>
        </div>
      </div>

      {/* Phones: slim bar, details on tap */}
      <details className="owner-mobile">
        <summary className="owner-mobile-bar">
          <Photo className="owner-mobile-photo" size={[54, 62]} />
          <span className="owner-mobile-id">
            <span className="owner-mobile-name">{OWNER}</span>
            <span className="owner-mobile-role">{ROLE}</span>
          </span>
          <span className="owner-mobile-toggle">Details <ChevronDown size={15} aria-hidden="true" /></span>
        </summary>
        <div className="owner-mobile-panel">
          <p className="owner-mobile-meta">{PROFESSION}<br />{QUALIFICATIONS}</p>
          <div className="owner-mobile-actions">
            <a className="owner-mobile-btn is-light" href={`tel:+91${OWNER_PHONE}`} aria-label={`Call ${OWNER} on ${OWNER_PHONE}`}><Phone size={15} aria-hidden="true" /> {OWNER_PHONE}</a>
            <a className="owner-mobile-btn" href={CHAMBER_MAP} target="_blank" rel="noopener noreferrer" aria-label={`Open ${OWNER}'s chamber location in Google Maps`}><MapPin size={15} aria-hidden="true" /> Chamber location</a>
          </div>
          <div className="owner-mobile-venture">
            <p className="owner-mobile-venture-label">Other venture</p>
            <p className="owner-mobile-venture-name">Kings Club, Restaurant &amp; Guest House</p>
            <div className="owner-mobile-actions">
              <a className="owner-mobile-btn" href={`tel:+91${VENTURE_PHONE}`} aria-label={`Call Kings Club, Restaurant and Guest House on ${VENTURE_PHONE}`}><Phone size={15} aria-hidden="true" /> {VENTURE_PHONE}</a>
              <a className="owner-mobile-btn" href={VENTURE_MAP} target="_blank" rel="noopener noreferrer" aria-label="Directions to Kings Club, Restaurant and Guest House in Google Maps"><Navigation size={15} aria-hidden="true" /> Directions</a>
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
