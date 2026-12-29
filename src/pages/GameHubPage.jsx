import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import GamePage from "./GamePage";
import BibleGame from "../components/BibleGame";
import TeamsPage from "./TeamsPage";
import LoginGate from "../components/LoginGate";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";
import { useInstalled } from "../hooks/useInstalled";
import { readGamePack, refreshGamePack } from "../offline/game";
import { isOffline } from "../offline/state";
import { CONTEST_TIMERS, ITEMS_PER_LEVEL, PRACTICE_SECONDS } from "../offline/engineRules";

const TABS = { trivia: "Practice", practice: "Practice", contests: "Contests", study: "Study", leaderboard: "Leaderboard" };

function Tile({ to, title, children }) {
  const id = `tile-${to.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <li>
      <Link to={to} aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className="card flex h-full min-h-24 flex-col justify-center gap-1 p-4">
        <span id={`${id}-title`} className="font-semibold text-[var(--blue-900)]">{title}</span>
        <span id={`${id}-text`} className="text-sm text-[var(--muted)]">{children}</span>
      </Link>
    </li>
  );
}

function Group({ id, title, children, wide = false }) {
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="font-semibold">{title}</h2>
      <ul role="list" className={`grid gap-3 ${wide ? "" : "grid-cols-2"}`}>{children}</ul>
    </section>
  );
}

function useGames(uid, installed) {
  const [state, setState] = useState({ games: [], loaded: false });
  useEffect(() => {
    const controller = new AbortController();
    let fresh = false;
    const done = (games) => { if (!controller.signal.aborted) setState({ games: games || [], loaded: true }); };
    const saved = installed
      ? readGamePack(uid).catch(() => null).then((pack) => {
        if (!fresh && (pack || isOffline())) done((pack?.games || []).filter((game) => game.items?.length));
        return pack;
      })
      : Promise.resolve(null);
    api("/api/engine/games", { signal: controller.signal }).then(async (data) => {
      fresh = true;
      const games = Array.isArray(data.games) ? data.games : [];
      done(games);
      // Keep the phone's copy current when games are added or switched off.
      const pack = await saved;
      if (!installed || controller.signal.aborted) return;
      const had = (pack?.games || []).map((game) => game.key);
      const wanted = games.filter((game) => game.in_pack).map((game) => game.key);
      let cleared = false;
      try { cleared = Boolean(uid && localStorage.getItem(`ccc-offline-cleared-${uid}`) === "1"); } catch { /* Storage is unavailable. */ }
      if (!cleared && (wanted.length !== had.length || wanted.some((key) => !had.includes(key)))) refreshGamePack(uid).catch(() => {});
    }).catch(() => { if (!fresh) saved.then((pack) => { if (!pack) done([]); }); });
    return () => controller.abort();
  }, [uid, installed]);
  return state;
}

export default function GameHubPage() {
  const { user, loading } = useAuth();
  const installed = useInstalled();
  const location = useLocation();
  const navigate = useNavigate();
  const uid = user?.uid || null;
  const { games, loaded } = useGames(uid, installed);
  const [teams, setTeams] = useState(false);
  useEffect(() => {
    api("/api/teams").then((data) => setTeams((data.teams || []).length > 0)).catch(() => setTeams(false));
  }, []);
  const params = new URLSearchParams(location.search);
  const play = params.get("play") || "";
  const tabName = (params.get("tab") || (play === "trivia" ? "trivia" : "")).toLowerCase();
  const tab = Object.hasOwn(TABS, tabName) ? TABS[tabName] : null;
  const contestId = params.get("contest");

  const shell = (back, label, children) => (
    <div className="mx-auto w-full max-w-[720px]">
      <div className="px-4"><Link to={back} className="inline-flex min-h-11 items-center text-sm text-[var(--blue-700)]"><span aria-hidden="true" className="mr-1">←</span>{label}</Link></div>
      {children}
    </div>
  );

  if (tabName === "teams") return shell("/game", "All games", <TeamsPage />);

  if (tab && (!play || play === "trivia")) {
    return shell("/game", "All games", (
      <GamePage
        key={`${tab}-${uid}`}
        initialTab={tab}
        onOtherContest={(contest) => navigate(`/game?play=${contest.game_type}&contest=${encodeURIComponent(contest.id)}`, { state: { start: contest.id, name: contest.game_name } })}
        extraBoards={games.length > 0 && (
          <nav aria-label="Other leaderboards" className="flex flex-wrap gap-2">
            {games.map((game) => <Link key={game.key} to={`/game?play=${game.key}&view=leaderboard`} className="btn-secondary">{game.name} leaderboard</Link>)}
          </nav>
        )}
      />
    ));
  }

  if (play) {
    if (loading) return <p className="p-6 text-center">Loading</p>;
    let game = games.find((item) => item.key === play);
    if (contestId) {
      if (!user) return shell("/game", "All games", <LoginGate />);
      // A contest that was already announced can still be played, so the server makes the decision.
      game ||= { key: play, name: location.state?.name || "Game", items_per_level: ITEMS_PER_LEVEL, timer: { practice_seconds: PRACTICE_SECONDS, contest_timers: CONTEST_TIMERS } };
      return shell("/game?tab=contests", "Contests", <BibleGame key={`${contestId}-${uid}`} game={game} contestId={contestId} autoStart={location.state?.start === contestId} />);
    }
    return shell("/game", "All games", game ? (
      <BibleGame key={`${play}-${uid}`} game={game} initialView={params.get("view") === "leaderboard" ? "leaderboard" : "practice"} />
    ) : <p className="p-6 text-center" role="status">{loaded ? "This game is not available right now." : "Loading"}</p>);
  }

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-5 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Game</h1>
      <Group id="hub-trivia" title="Trivia" wide>
        <Tile to="/game?play=trivia" title="Trivia Practice">Answer Bible and church questions and move up the levels.</Tile>
      </Group>
      {games.length > 0 && (
        <Group id="hub-bible" title="Bible Games">
          {games.map((game) => <Tile key={game.key} to={`/game?play=${game.key}`} title={game.name}>{game.description}</Tile>)}
        </Group>
      )}
      <Group id="hub-more" title="Compete and learn">
        {teams && <Tile to="/game?tab=teams" title="Teams">Join a team and play the weekly challenge.</Tile>}
        <Tile to="/game?tab=contests" title="Contests">Play live contests and win prizes.</Tile>
        <Tile to="/game?tab=study" title="Study">Read questions with their answers.</Tile>
        <Tile to="/game?tab=leaderboard" title="Leaderboard">See the top players.</Tile>
      </Group>
    </div>
  );
}
