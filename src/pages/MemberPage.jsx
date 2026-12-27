import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../apiClient";
import Avatar from "../components/Avatar";
import { PremiumBadge, premiumDate } from "../components/Premium";

export default function MemberPage() {
  const { id } = useParams();
  const [member, setMember] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setMember(null);
    setError("");
    api(`/api/members/${encodeURIComponent(id)}`)
      .then((data) => { if (!cancelled) setMember(data.member); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [id]);

  if (error) return <p className="p-6 text-center" role="alert">{error}</p>;
  if (!member) return <p className="p-6">Loading</p>;
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-6">
      <section className={`card flex flex-col items-center gap-3 p-6 ${member.premium ? "profile-premium" : ""}`}>
        <Avatar name={member.display_name} photo={member.photo_url} size={80} premium={member.premium} />
        <h1 className="break-words text-xl font-semibold">{member.display_name}<PremiumBadge premium={member.premium} /></h1>
        {member.premium && <p className="text-sm">Premium member since {premiumDate(member.premium_since)}</p>}
      </section>
    </div>
  );
}
