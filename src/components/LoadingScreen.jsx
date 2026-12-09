import React from 'react';

export default function LoadingScreen({ label = 'Loading GO CERTIFY' }) {
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className="loading-mark" aria-hidden="true"><span>GO</span></div>
      <p>{label}</p>
    </div>
  );
}
