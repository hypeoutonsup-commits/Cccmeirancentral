import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import Leaderboard from "../components/Leaderboard";
import { api } from "../apiClient";

const SAMPLE_QUESTIONS = [
  { question: "Who built the ark?", options: ["Moses", "Noah", "Abraham", "David"], correct: 1 },
  { question: "How many days and nights did Jesus fast in the wilderness?", options: ["30", "40", "50", "7"], correct: 1 },
  { question: "What is the first book of the Bible?", options: ["Exodus", "Genesis", "Matthew", "Psalms"], correct: 1 },
  { question: "Who was the first king of Israel?", options: ["David", "Solomon", "Saul", "Samuel"], correct: 2 },
  { question: "In which city was Jesus born?", options: ["Nazareth", "Jerusalem", "Bethlehem", "Capernaum"], correct: 2 }
];

export default function GamePage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState("Practice");
  const [contestNotice, setContestNotice] = useState("");
  const [contests, setContests] = useState([]);
  const [joining, setJoining] = useState("");
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [score, setScore] = useState(0);
  const [timeLeft, setTimeLeft] = useState(10);
  const [gameActive, setGameActive] = useState(false);
  const [eliminated, setEliminated] = useState(false);
  const [shuffledOptions, setShuffledOptions] = useState([]);

  useEffect(() => {
    api("/api/contests").then((data) => setContests(data.contests)).catch(() => setContests([]));
  }, []);

  const startGame = () => {
    setContestNotice("");
    setGameActive(true);
    setCurrentQuestion(0);
    setScore(0);
    setEliminated(false);
    setTimeLeft(10);
    shuffleCurrentQuestion(0);
  };

  const joinContest = async (contestId) => {
    if (!user) {
      setContestNotice("Only logged-in members can join a contest. Practice is open to everyone.");
      return;
    }
    if (joining) return;
    setJoining(contestId);
    try {
      await api("/api/contests/enter", { method: "POST", body: { contest_id: contestId } });
      setContestNotice("You are entered in this contest.");
    } catch (error) {
      setContestNotice(error.message);
    } finally {
      setJoining("");
    }
  };

  const shuffleCurrentQuestion = (index) => {
    const q = SAMPLE_QUESTIONS[index];
    const options = [...q.options];
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    setShuffledOptions(options);
  };

  useEffect(() => {
    if (!gameActive || eliminated) return;
    if (timeLeft <= 0) {
      handleAnswer(-1);
      return;
    }
    const timer = setTimeout(() => setTimeLeft(timeLeft - 1), 1000);
    return () => clearTimeout(timer);
  }, [timeLeft, gameActive, eliminated]);

  const finishPractice = (finalScore) => {
    if (user) api("/api/practice-score", { method: "POST", body: { score: finalScore } }).catch(() => {});
  };

  const handleAnswer = (selectedIndex) => {
    if (eliminated) return;
    const q = SAMPLE_QUESTIONS[currentQuestion];
    const correctOption = q.options[q.correct];
    const isCorrect = selectedIndex >= 0 && shuffledOptions[selectedIndex] === correctOption;

    if (isCorrect) {
      const nextScore = score + 1;
      setScore(nextScore);
      if (currentQuestion + 1 < SAMPLE_QUESTIONS.length) {
        setCurrentQuestion(currentQuestion + 1);
        const nextTime = currentQuestion >= 3 ? 5 : currentQuestion >= 1 ? 7 : 10;
        setTimeLeft(nextTime);
        shuffleCurrentQuestion(currentQuestion + 1);
      } else {
        setGameActive(false);
        finishPractice(nextScore);
        alert(`Game finished! Score: ${nextScore}`);
      }
    } else {
      setEliminated(true);
      setGameActive(false);
      finishPractice(score);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <div className="flex gap-2 px-4 py-3">
        {["Contests", "Practice", "Leaderboard"].map(tab => (
          <button key={tab} type="button" onClick={() => { setActiveTab(tab); setGameActive(false); setEliminated(false); setContestNotice(""); }} className={`min-h-11 rounded-full px-4 text-sm ${activeTab === tab ? "bg-[var(--blue-700)] text-white" : "bg-white"}`}>
            {tab}
          </button>
        ))}
      </div>

      {activeTab === "Leaderboard" && <Leaderboard />}

      {activeTab === "Contests" && (
        <div className="space-y-3 px-4 pb-8">
          <p className="text-center text-sm text-[var(--muted)]">Only logged-in members can join a contest.</p>
          {contestNotice && <p role="alert" className="text-center text-sm text-[var(--danger)]">{contestNotice}</p>}
          {contests.map((contest) => (
            <div key={contest.id} className="card flex items-center justify-between p-4">
              <p className="font-medium">{contest.title}</p>
              <button type="button" disabled={joining === contest.id} onClick={() => joinContest(contest.id)} className="btn-primary">
                {joining === contest.id ? "Joining…" : "Join"}
              </button>
            </div>
          ))}
          {contests.length === 0 && <p className="card p-6 text-center text-sm text-[var(--muted)]">No contests yet</p>}
        </div>
      )}

      {activeTab === "Practice" && !gameActive && !eliminated && (
        <div className="p-6 text-center">
          <p className="mb-4 text-[var(--muted)]">Anyone can play practice.</p>
          <button type="button" onClick={startGame} className="btn-primary">Start Play</button>
        </div>
      )}

      {gameActive && !eliminated && activeTab === "Practice" && (
        <div className="p-4">
          <div className="mb-4 flex justify-between text-sm">
            <span>Question {currentQuestion + 1}</span>
            <span className="font-bold text-[var(--blue-700)]">{timeLeft}s</span>
            <span>Score: {score}</span>
          </div>
          <div className="card mb-4 p-5">
            <p className="font-medium">{SAMPLE_QUESTIONS[currentQuestion].question}</p>
          </div>
          <div className="space-y-2">
            {shuffledOptions.map((opt, idx) => (
              <button key={idx} type="button" onClick={() => handleAnswer(idx)} className="card min-h-11 w-full p-3 text-left">{opt}</button>
            ))}
          </div>
        </div>
      )}

      {eliminated && (
        <div className="p-8 text-center">
          <p className="mb-2 text-lg font-medium text-[var(--blue-900)]">End of the journey for this round</p>
          <p className="mb-4 text-[var(--muted)]">Try again next time</p>
          <p className="text-sm">Your score: {score}</p>
          <button type="button" onClick={() => { setEliminated(false); setGameActive(false); }} className="mt-4 text-[var(--blue-700)]">Back</button>
        </div>
      )}
    </div>
  );
}
