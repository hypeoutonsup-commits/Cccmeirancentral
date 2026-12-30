import React from "react";
import { Link } from "react-router-dom";

export default function EmptyState({ icon: Icon, line, action, to, onAction }) {
  return (
    <div className="card space-y-3 p-6 text-left">
      {Icon && <Icon size={28} aria-hidden="true" className="text-[var(--blue-700)]" />}
      <p>{line}</p>
      {action && to && <Link to={to} className="btn-primary inline-flex">{action}</Link>}
      {action && onAction && <button type="button" className="btn-primary" onClick={onAction}>{action}</button>}
    </div>
  );
}
