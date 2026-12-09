import React from 'react';
import { Image } from 'react-bootstrap';
import UA from '../images/ua.png';

export default function BrandPanel() {
  return (
    <aside className="brand-panel" aria-label="About GO CERTIFY">
      <div className="brand-panel-top">
        <Image src={UA} className="brand-panel-logo" alt="University of the Assumption seal" />
        <span className="brand-panel-tag">GO CERTIFY</span>
      </div>

      <div className="brand-panel-copy">
        <p className="eyebrow">YOUR CAMPUS, YOUR CREDENTIAL</p>
        <h2>Make the next step the easy one.</h2>
        <p>
          Find your assigned practice and certification exam codes in one place.
        </p>
      </div>

      <div className="brand-panel-footer">
        <span className="brand-panel-rule" aria-hidden="true" />
        <span>UNIVERSITY OF THE ASSUMPTION</span>
        <span className="brand-panel-year">CERTIFY</span>
      </div>
    </aside>
  );
}
