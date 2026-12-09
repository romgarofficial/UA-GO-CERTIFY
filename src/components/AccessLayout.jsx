import React from 'react';
import BrandPanel from './BrandPanel';

export default function AccessLayout({ eyebrow, title, description, children }) {
  return (
    <div className="access-page">
      <div className="access-layout">
        <section className="access-card" aria-labelledby="access-title">
          <header className="access-heading">
            <p className="eyebrow">{eyebrow}</p>
            <h1 id="access-title">{title}</h1>
            <p>{description}</p>
          </header>
          {children}
        </section>
        <BrandPanel />
      </div>
    </div>
  );
}
