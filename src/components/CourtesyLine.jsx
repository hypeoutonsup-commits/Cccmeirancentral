import React from "react";
import { courtesyFromCredit } from "../../brand.js";

export default function CourtesyLine({ credit, href }) {
  const item = courtesyFromCredit(credit, href);
  if (!item.href) return <p className="text-sm">{item.label}</p>;
  return (
    <p className="text-sm">
      Courtesy:{" "}
      <a href={item.href} target="_blank" rel="noopener noreferrer">{item.label.replace(/^Courtesy:\s*/, "")}</a>
    </p>
  );
}
