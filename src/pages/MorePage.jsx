import React from "react";
import { Link } from "react-router-dom";
import {
  BookOpen, CalendarDays, ChevronRight, Gamepad2, Heart, Info, Mail, MessageCircle,
  Settings, Shield, Sparkles, Trophy, User, Users, HandHeart,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { PremiumEntry } from "../components/Premium";
import InstallButton from "../components/InstallButton";
import OfflineContent from "../components/OfflineContent";
import { useBrand } from "../brandClient";

function Row({ to, icon: Icon, children }) {
  return (
    <Link to={to} className="menu-row card px-4">
      <Icon size={20} aria-hidden="true" className="shrink-0 text-[var(--blue-700)]" />
      <span className="min-w-0 flex-1">{children}</span>
      <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-[var(--muted)]" />
    </Link>
  );
}

function Group({ title, children }) {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-semibold text-[var(--muted)]">{title}</h2>
      {children}
    </section>
  );
}

export default function MorePage() {
  const { isAdmin, user } = useAuth();
  const brand = useBrand();
  const learnMoreReady = false;
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-5 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">More</h1>
      <Group title="Devotion">
        <Row to="/devotion" icon={BookOpen}>Devotion</Row>
      </Group>
      <Group title="Play">
        <Row to="/game" icon={Gamepad2}>Game</Row>
        <Row to="/game?tab=contests" icon={Trophy}>{brand.cup_name}</Row>
        <Row to="/hall-of-fame" icon={Trophy}>Hall of Fame</Row>
      </Group>
      <Group title="Community">
        <Row to="/community?tab=Message" icon={MessageCircle}>Message</Row>
        <Row to="/community?tab=Events" icon={CalendarDays}>Events</Row>
        <Row to="/donate?tab=Needs" icon={Heart}>Needs</Row>
      </Group>
      <Group title="My account">
        <Row to="/profile" icon={User}>Profile</Row>
        {user && <Row to="/invite" icon={Users}>Invite friends</Row>}
        {user && <div className="card flex min-h-12 items-center gap-3 px-4"><Sparkles size={20} aria-hidden="true" className="text-[var(--gold-ink)]" /><PremiumEntry /></div>}
        {user && <Row to="/supporters" icon={HandHeart}>Supporters</Row>}
        <InstallButton />
        <OfflineContent />
        <Row to="/settings" icon={Settings}>Settings</Row>
        {isAdmin && <Link to="/admin" className="menu-row card px-4"><Shield size={20} aria-hidden="true" className="shrink-0 text-[var(--blue-700)]" /><span className="min-w-0 flex-1">Admin Panel</span><ChevronRight size={18} aria-hidden="true" className="shrink-0 text-[var(--muted)]" /></Link>}
      </Group>
      <Group title="About">
        {learnMoreReady && <Row to="/learn-more" icon={Info}>Learn More</Row>}
        <Row to="/become-a-sponsor" icon={Sparkles}>Become a sponsor</Row>
        <Row to="/contact" icon={Mail}>Contact Us</Row>
        <Row to="/terms" icon={Info}>Terms of Use</Row>
        <Row to="/guidelines" icon={Info}>Community Guidelines</Row>
        <Row to="/privacy" icon={Shield}>Privacy Policy</Row>
      </Group>
    </div>
  );
}
