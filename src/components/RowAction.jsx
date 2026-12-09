import React from 'react';
import { OverlayTrigger, Tooltip } from 'react-bootstrap';
import { Link } from 'react-router-dom';

export const rowIcon = { size: 15, strokeWidth: 1.8, 'aria-hidden': true };

export default function RowAction({ label, className = '', disabled = false, onClick, to, children }) {
  const classNames = `row-action${className ? ` ${className}` : ''}`;
  const control = to
    ? <Link className={classNames} to={to} aria-label={label}>{children}</Link>
    : <button type="button" className={classNames} disabled={disabled} aria-label={label} onClick={onClick}>{children}</button>;
  return (
    <OverlayTrigger placement="top" delay={{ show: 200, hide: 0 }} overlay={<Tooltip className="row-action-tooltip">{label}</Tooltip>}>
      <span className="row-action-wrap">{control}</span>
    </OverlayTrigger>
  );
}
