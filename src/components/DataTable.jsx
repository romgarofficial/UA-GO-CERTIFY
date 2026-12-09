import React, { useState } from 'react';

const PAGE_SIZE = 15;

export default function DataTable({ columns, rows, rowKey, label, emptyMessage = 'No records found.',
  page, total, onPageChange }) {
  const [localPage, setLocalPage] = useState(1);
  const controlled = typeof onPageChange === 'function';
  const count = controlled ? total : rows.length;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const current = Math.min(controlled ? page : localPage, pages);
  const visible = controlled ? rows.slice(0, PAGE_SIZE) : rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const changePage = controlled ? onPageChange : setLocalPage;
  const start = count ? (current - 1) * PAGE_SIZE + 1 : 0;
  const end = count ? Math.min((current - 1) * PAGE_SIZE + visible.length, count) : 0;

  return (
    <div className="data-table">
      <div className="report-table-wrap">
        <table className="report-table" aria-label={label}>
          <thead><tr>{columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
          <tbody>
            {visible.length === 0 ? <tr><td colSpan={columns.length}>{emptyMessage}</td></tr> : visible.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((column, index) => {
                  const className = column.uppercase ? 'text-uppercase' : undefined;
                  return index === 0
                    ? <th key={column.key} scope="row" className={className}>{column.render(row)}</th>
                    : <td key={column.key} className={className}>{column.render(row)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="data-table-footer">
        <span aria-live="polite">Showing {start}–{end} of {count}</span>
        <nav className="data-table-pagination" aria-label={`${label} pages`}>
          <button type="button" className="result-button" disabled={current <= 1} onClick={() => changePage(current - 1)}>Previous</button>
          <span>Page {current} of {pages}</span>
          <button type="button" className="result-button" disabled={current >= pages} onClick={() => changePage(current + 1)}>Next</button>
        </nav>
      </div>
    </div>
  );
}
