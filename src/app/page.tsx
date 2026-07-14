
"use client";

import { AnimatePresence, motion } from "framer-motion";
import { createClient, type Session, type User } from "@supabase/supabase-js";
import { AnimatedButton, Confetti, useToast, Toasts } from "@/components/playful";
import { useEffect, useMemo, useState } from "react";

type AuthMode = "login" | "signup";

type QuestionDraft = {
  question: string;
  answers: string[];
  correctIndex: number | null;
};

type Vault = {
  id: string;
  externalId?: string;
  vaultName: string;
  questions: Array<{
    question: string;
    answers: string[];
    correctAnswer: string;
    correctAnswerHash: string;
  }>;
  pattern: number[];
  patternHash: string;
  encryptedSecret: string;
  failedAttempts: number;
  lockoutUntil: string | null;
};

type UnlockState = "idle" | "quiz" | "pattern" | "revealed";

const STORAGE_KEY = "passlaksh-demo-vaults";
const AUTH_STORAGE_KEY = "passlaksh-demo-auth";
const DOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

function createId() {
  return Math.random().toString(36).slice(2, 10);
}

function shuffle<T>(items: T[]) {
  return [...items].sort(() => Math.random() - 0.5);
}

function toBase64(buffer: ArrayBuffer | Uint8Array) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function fromBase64(value: string) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return bytes;
}

async function encryptSecret(secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
  const encodedSecret = new TextEncoder().encode(secret);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encodedSecret
  );
  const exportedKey = await crypto.subtle.exportKey("raw", key);

  return {
    encryptedSecret: JSON.stringify({
      iv: toBase64(iv),
      ciphertext: toBase64(ciphertext),
      key: toBase64(exportedKey),
    }),
  };
}

async function decryptSecret(payload: string) {
  const parsed = JSON.parse(payload) as {
    iv: string;
    ciphertext: string;
    key: string;
  };
  const key = await crypto.subtle.importKey(
    "raw",
    fromBase64(parsed.key),
    { name: "AES-GCM" },
    false,
    ["decrypt"]
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(parsed.iv) },
    key,
    fromBase64(parsed.ciphertext)
  );
  return new TextDecoder().decode(decrypted);
}

async function hashValue(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function generateDecoySecret(vaultName: string) {
  const decoyOptions = [
    "hunter2",
    "password123",
    "open-sesame",
    "letmein!",
    "secret-000",
    "backup-key-42",
  ];
  const base = vaultName.trim() ? vaultName.trim().replace(/\s+/g, "-").toLowerCase() : "vault";
  const decoySuffix = decoyOptions[Math.floor(Math.random() * decoyOptions.length)];
  return `${base}-${decoySuffix}-${Math.random().toString(36).slice(2, 6)}`;
}

function readVaults() {
  if (typeof window === "undefined") {
    return [] as Vault[];
  }
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Vault[]) : [];
}

function writeVaults(vaults: Vault[]) {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(vaults));
  }
}

async function invokeEdgeFunction(functionName: string, payload: Record<string, unknown>) {
  if (!supabaseUrl || !supabaseAnonKey || !supabase) {
    throw new Error("Supabase is not configured.");
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();
  const response = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabaseAnonKey,
      Authorization: session?.access_token ? `Bearer ${session.access_token}` : "",
      "x-client-info": "passlaksh",
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((data as { error?: string }).error || `Request failed for ${functionName}`);
  }

  return data as Record<string, unknown>;
}

export default function Home() {
  const [authMode, setAuthMode] = useState<AuthMode>("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [vaults, setVaults] = useState<Vault[]>([]);
  const [activeView, setActiveView] = useState<"auth" | "dashboard" | "setup" | "unlock" | "reveal">("auth");
  const [questionDrafts, setQuestionDrafts] = useState<QuestionDraft[]>([]);
  const [setupStep, setSetupStep] = useState(0);
  const [vaultName, setVaultName] = useState("");
  const [secret, setSecret] = useState("");
  const [patternDraft, setPatternDraft] = useState<number[]>([]);
  const [patternConfirm, setPatternConfirm] = useState<number[]>([]);
  const [patternStage, setPatternStage] = useState<"draw" | "confirm">("draw");
  const [selectedVaultId, setSelectedVaultId] = useState<string | null>(null);
  const [unlockIndex, setUnlockIndex] = useState(0);
  const [unlockState, setUnlockState] = useState<UnlockState>("idle");
  const [quizOptions, setQuizOptions] = useState<string[]>([]);
  const [unlockFeedback, setUnlockFeedback] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [isDecoy, setIsDecoy] = useState(false);
  const [countdown, setCountdown] = useState(30);
  const [savingStatus, setSavingStatus] = useState<string | null>(null);
  const [fireConfetti, setFireConfetti] = useState(false);
  const { toasts, push } = useToast();

  useEffect(() => {
    const storedUser = window.localStorage.getItem(AUTH_STORAGE_KEY);
    const storedSession = window.localStorage.getItem("passlaksh-demo-session");
    if (storedUser) {
      setUser(JSON.parse(storedUser) as User);
      setSession(storedSession ? (JSON.parse(storedSession) as Session) : null);
    }

    if (supabase) {
      void supabase.auth.getSession().then(({ data: { session } }) => {
        if (session?.user) {
          setUser(session.user);
          setSession(session);
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session.user));
          window.localStorage.setItem("passlaksh-demo-session", JSON.stringify(session));
        }
      });

      const { data: authListener } = supabase.auth.onAuthStateChange((_, session) => {
        setSession(session);
        setUser(session?.user || null);
        if (session?.user) {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session.user));
          window.localStorage.setItem("passlaksh-demo-session", JSON.stringify(session));
        } else {
          window.localStorage.removeItem(AUTH_STORAGE_KEY);
          window.localStorage.removeItem("passlaksh-demo-session");
        }
      });

      return () => authListener.subscription.unsubscribe();
    }

    setLoading(false);
    return undefined;
  }, []);

  useEffect(() => {
    const syncVaults = async () => {
      if (user) {
        try {
          // Try to fetch vaults from Supabase first (syncs across devices)
          if (supabase) {
            const result = await invokeEdgeFunction("list-vaults", {});
            const supabaseVaults = result.vaults as Vault[] | undefined;
            if (supabaseVaults && Array.isArray(supabaseVaults)) {
              // Merge with local vaults (prefer Supabase versions for synced ones)
              const localVaults = readVaults();
              const merged = supabaseVaults.map(sv => ({
                ...sv,
                // Use local pattern data if available (not stored in DB)
                pattern: localVaults.find(lv => lv.id === sv.id)?.pattern || [],
              }));
              setVaults(merged);
              writeVaults(merged);
              setActiveView("dashboard");
              setLoading(false);
              return;
            }
          }
        } catch {
          // Supabase sync failed, fall back to local storage
        }

        // Fall back to local vaults
        const storedVaults = readVaults();
        setVaults(storedVaults);
        setActiveView("dashboard");
      } else {
        setActiveView("auth");
      }
      setLoading(false);
    };

    void syncVaults();
  }, [user]);

  useEffect(() => {
    if (unlockState !== "revealed") {
      return;
    }
    setCountdown(30);
    const timer = window.setInterval(() => {
      setCountdown((current) => {
        if (current <= 1) {
          window.clearInterval(timer);
          setRevealedSecret(null);
          setUnlockState("idle");
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [unlockState]);

  const selectedVault = useMemo(
    () => vaults.find((vault) => vault.id === selectedVaultId) || null,
    [selectedVaultId, vaults]
  );

  const canAdvance = useMemo(() => {
    const current = questionDrafts[setupStep];
    if (!current) {
      return false;
    }
    return Boolean(current.question.trim()) && current.answers.every(Boolean) && current.answers.every((answer, index) => answer.trim().toLowerCase() !== "") && current.correctIndex !== null;
  }, [questionDrafts, setupStep]);

  const currentQuestion = selectedVault?.questions?.[unlockIndex];

  const handleAuthSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError(null);
    setLoading(true);

    try {
      if (supabase) {
        if (authMode === "signup") {
          const { data, error } = await supabase.auth.signUp({ email, password });
          if (error) throw error;
          if (data.user) {
            setUser(data.user);
            setSession(data.session);
            window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(data.user));
            if (data.session) {
              window.localStorage.setItem("passlaksh-demo-session", JSON.stringify(data.session));
            }
          }
        } else {
          const { data, error } = await supabase.auth.signInWithPassword({ email, password });
          if (error) throw error;
          setUser(data.user);
          setSession(data.session);
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(data.user));
          if (data.session) {
            window.localStorage.setItem("passlaksh-demo-session", JSON.stringify(data.session));
          }
        }
      } else {
        const demoUser = { id: createId(), email } as User;
        setUser(demoUser);
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(demoUser));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Authentication failed.";
      setAuthError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
    setSession(null);
    window.localStorage.removeItem(AUTH_STORAGE_KEY);
    window.localStorage.removeItem("passlaksh-demo-session");
    setActiveView("auth");
  };

  const startSetup = () => {
    setQuestionDrafts(
      Array.from({ length: 6 }, () => ({
        question: "",
        answers: ["", "", "", "", ""],
        correctIndex: null,
      }))
    );
    setSetupStep(0);
    setVaultName("");
    setSecret("");
    setPatternDraft([]);
    setPatternConfirm([]);
    setPatternStage("draw");
    setActiveView("setup");
  };

  const updateDraft = (
    stepIndex: number,
    field: keyof QuestionDraft,
    value: string | number | string[] | null
  ) => {
    setQuestionDrafts((current) => {
      const next = [...current];
      const item = { ...next[stepIndex] };
      if (field === "question") {
        item.question = typeof value === "string" ? value : item.question;
      } else if (field === "answers") {
        item.answers = Array.isArray(value) ? value : item.answers;
      } else if (field === "correctIndex") {
        item.correctIndex = typeof value === "number" || value === null ? value : item.correctIndex;
      }
      next[stepIndex] = item;
      return next;
    });
  };

  const updateAnswer = (stepIndex: number, answerIndex: number, value: string) => {
    setQuestionDrafts((current) => {
      const next = [...current];
      const item = { ...next[stepIndex] };
      item.answers = [...item.answers];
      item.answers[answerIndex] = value;
      next[stepIndex] = item;
      return next;
    });
  };

  const handlePatternDot = (index: number) => {
    if (patternStage === "draw") {
      setPatternDraft((current) => {
        if (current.includes(index)) {
          return current;
        }
        return [...current, index];
      });
      return;
    }

    setPatternConfirm((current) => {
      if (current.includes(index)) {
        return current;
      }
      return [...current, index];
    });
  };

  const confirmPattern = () => {
    if (patternStage === "draw") {
      if (patternDraft.length < 4) {
        setSavingStatus("Pick at least 4 dots to continue.");
        return;
      }
      setPatternStage("confirm");
      setPatternConfirm([]);
      setSavingStatus("Repeat your pattern to confirm it.");
      return;
    }

    if (patternDraft.join(",") !== patternConfirm.join(",")) {
      setSavingStatus("The confirmation pattern did not match. Please draw it again.");
      setPatternConfirm([]);
      return;
    }

    setSavingStatus(null);
  };

  const saveVault = async () => {
    if (!vaultName.trim() || !secret.trim() || patternDraft.length < 4 || patternStage !== "confirm") {
      setSavingStatus("Complete each step and confirm the pattern before saving.");
      return;
    }

    setSavingStatus("Encrypting your secret and saving the vault...");

    const completedQuestions = questionDrafts.slice(0, 6).map((draft) => {
      const correctAnswer = draft.answers[draft.correctIndex ?? 0] ?? "";
      return {
        question: draft.question,
        answers: draft.answers,
        correctAnswer,
        correctAnswerHash: "",
      };
    });

    try {
      const { encryptedSecret } = await encryptSecret(secret);
      const patternHash = await hashValue(patternDraft.join("-"));
      const vault: Vault = {
        id: createId(),
        vaultName: vaultName.trim(),
        questions: await Promise.all(
          completedQuestions.map(async (question) => ({
            ...question,
            correctAnswerHash: await hashValue(question.correctAnswer),
          }))
        ),
        pattern: patternDraft,
        patternHash,
        encryptedSecret,
        failedAttempts: 0,
        lockoutUntil: null,
      };

      if (supabase && user) {
        try {
          const result = await invokeEdgeFunction("create-vault", {
            vaultName: vault.vaultName,
            questions: vault.questions.map((question) => ({
              question: question.question,
              answers: question.answers,
              correctAnswer: question.correctAnswer,
              correctAnswerHash: question.correctAnswerHash,
            })),
            patternHash: vault.patternHash,
            encryptedSecret: vault.encryptedSecret,
          });
          vault.externalId = result.vaultId as string | undefined;
        } catch {
          setSavingStatus("Saved locally while Supabase sync is pending.");
        }
      }

      const nextVaults = [vault, ...vaults];
      setVaults(nextVaults);
      writeVaults(nextVaults);
      setSavingStatus("Vault saved securely. You can unlock it anytime.");
      setActiveView("dashboard");
      setSelectedVaultId(vault.id);
      setVaultName("");
      setSecret("");
      setPatternDraft([]);
      setPatternConfirm([]);
      setPatternStage("draw");
      setQuestionDrafts([]);
      // celebratory feedback
      setFireConfetti(true);
      push("Vault saved — nice!", "success");
      setTimeout(() => setFireConfetti(false), 1600);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to save vault.";
      setSavingStatus(message);
    }
  };

  const openVault = (vault: Vault) => {
    setSelectedVaultId(vault.id);
    setUnlockIndex(0);
    setUnlockState("quiz");
    setUnlockFeedback(null);
    setRevealedSecret(null);
    setIsDecoy(false);
    setQuizOptions(shuffle(vault.questions[0]?.answers || []));
    setActiveView("unlock");
  };

  const deleteVault = async (vaultId: string) => {
    const nextVaults = vaults.filter((vault) => vault.id !== vaultId);
    const vaultToDelete = vaults.find((vault) => vault.id === vaultId);

    // Delete from Supabase if it has an externalId
    if (vaultToDelete?.externalId && user && supabase) {
      try {
        await invokeEdgeFunction("delete-vault", {
          vaultId: vaultToDelete.externalId,
        });
      } catch {
        // Continue with local deletion even if Supabase sync fails
      }
    }

    setVaults(nextVaults);
    writeVaults(nextVaults);
    if (selectedVaultId === vaultId) {
      setSelectedVaultId(null);
      setActiveView("dashboard");
      setUnlockState("idle");
      setUnlockFeedback(null);
      setRevealedSecret(null);
      setIsDecoy(false);
    }
    push("Vault deleted", "success");
  };

  const handleAnswerSelect = async (answer: string) => {
    if (!selectedVault || unlockState !== "quiz") {
      return;
    }

    const currentQuestion = selectedVault.questions[unlockIndex];
    let isCorrect = (await hashValue(answer)) === currentQuestion.correctAnswerHash;
    let nextAttempts = selectedVault.failedAttempts;
    let lockoutMinutes = 0;
    let lockoutUntil: string | null = null;

    if (selectedVault.externalId && user && supabase) {
      try {
        const result = await invokeEdgeFunction("verify-answer", {
          vaultId: selectedVault.externalId,
          answer,
          questionIndex: unlockIndex + 1,
        });
        isCorrect = Boolean(result.correct);
        if (!isCorrect) {
          nextAttempts = Number(result.failedAttempts ?? selectedVault.failedAttempts + 1);
          lockoutMinutes = Number(result.lockoutMinutes ?? 0);
          lockoutUntil = (result.lockoutUntil as string | null) ?? null;
        }
      } catch {
        isCorrect = (await hashValue(answer)) === currentQuestion.correctAnswerHash;
      }
    }

    if (!isCorrect) {
      const resolvedLockoutMinutes = lockoutMinutes || (nextAttempts === 1 ? 1 : nextAttempts === 2 ? 15 : 24 * 60);
      const resolvedLockoutUntil = lockoutUntil || new Date(Date.now() + resolvedLockoutMinutes * 60_000).toISOString();
      const updatedVaults = vaults.map((vault) =>
        vault.id === selectedVault.id
          ? { ...vault, failedAttempts: nextAttempts, lockoutUntil: resolvedLockoutUntil }
          : vault
      );
      setVaults(updatedVaults);
      writeVaults(updatedVaults);
      const decoy = generateDecoySecret(selectedVault.vaultName);
      setRevealedSecret(decoy);
      setIsDecoy(true);
      setUnlockState("revealed");
      setUnlockFeedback(`Incorrect answer. This is a decoy secret; the real vault remains locked.`);
      return;
    }

    if (unlockIndex === selectedVault.questions.length - 1) {
      setUnlockState("pattern");
      setUnlockFeedback("Great. Now draw the pattern lock.");
      return;
    }

    setUnlockIndex((current) => current + 1);
    setQuizOptions(shuffle(selectedVault.questions[unlockIndex + 1]?.answers || []));
    setUnlockFeedback(null);
  };

  const handlePatternSubmit = async (pattern: number[]) => {
    if (!selectedVault) {
      return;
    }

    let isMatch = (await hashValue(pattern.join("-"))) === selectedVault.patternHash;
    if (selectedVault.externalId && user && supabase) {
      try {
        const result = await invokeEdgeFunction("verify-pattern", {
          vaultId: selectedVault.externalId,
          pattern,
        });
        isMatch = Boolean(result.correct);
      } catch {
        isMatch = (await hashValue(pattern.join("-"))) === selectedVault.patternHash;
      }
    }

    if (!isMatch) {
      setUnlockFeedback("Pattern mismatch. Please try again.");
      return;
    }

    let secretText = "";
    if (selectedVault.externalId && user && supabase) {
      try {
        const result = await invokeEdgeFunction("reveal-secret", {
          vaultId: selectedVault.externalId,
        });
        secretText = await decryptSecret(result.encryptedSecret as string);
      } catch {
        secretText = await decryptSecret(selectedVault.encryptedSecret);
      }
    } else {
      secretText = await decryptSecret(selectedVault.encryptedSecret);
    }

    setRevealedSecret(secretText);
    setUnlockState("revealed");
    setUnlockFeedback("Secret unlocked. Copy it before it hides again.");
  };

  const resetSetup = () => {
    setQuestionDrafts([]);
    setSetupStep(0);
    setVaultName("");
    setSecret("");
    setPatternDraft([]);
    setPatternConfirm([]);
    setPatternStage("draw");
    setActiveView("dashboard");
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(circle_at_top,_#111827,_#030712)] text-white">
        <p className="text-lg">Loading PassLaksh…</p>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#111827,_#030712)] text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-8 sm:px-6 lg:px-8">
        <header className="mb-6 flex items-center justify-between rounded-2xl border border-white/10 bg-white/10 px-4 py-4 shadow-2xl backdrop-blur">
          <div>
            <p className="text-sm uppercase tracking-[0.35em] text-cyan-300">PassLaksh</p>
            <h1 className="text-2xl font-semibold">Secure vaults that feel effortless</h1>
          </div>
          {user ? (
            <button
              onClick={handleLogout}
              className="rounded-full border border-white/20 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10"
            >
              Logout
            </button>
          ) : null}
        </header>

        <AnimatePresence mode="wait">
          {activeView === "auth" ? (
            <motion.section
              key="auth"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="grid flex-1 gap-6 lg:grid-cols-[1.1fr_0.9fr]"
            >
              <div className="rounded-3xl border border-white/10 bg-slate-950/60 p-8 shadow-2xl">
                <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Zero typing unlock</p>
                <h2 className="mt-3 text-4xl font-semibold">Unlock with memory, not memorized passwords.</h2>
                <p className="mt-4 max-w-xl text-lg text-slate-300">
                  PassLaksh combines six guided questions and a visual pattern lock so your most sensitive passwords stay protected without a brittle master password.
                </p>
                <ul className="mt-6 space-y-3 text-sm text-slate-300">
                  <li>• Six personalized security questions</li>
                  <li>• A drawn pattern lock with anti-brute-force lockouts</li>
                  <li>• Client-side encryption before anything reaches storage</li>
                </ul>
              </div>

              <form onSubmit={handleAuthSubmit} className="rounded-3xl border border-white/10 bg-slate-950/70 p-8 shadow-2xl">
                <div className="mb-6 flex rounded-full bg-white/10 p-1">
                  {(["signup", "login"] as AuthMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setAuthMode(mode)}
                      className={`flex-1 rounded-full px-4 py-2 text-sm font-medium capitalize transition ${authMode === mode ? "bg-cyan-500 text-slate-950" : "text-slate-300"}`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
                <label className="mb-4 block text-sm text-slate-300">
                  Email
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 outline-none ring-0"
                    placeholder="you@example.com"
                    required
                  />
                </label>
                <label className="mb-4 block text-sm text-slate-300">
                  Password
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 outline-none ring-0"
                    placeholder="Minimum 6 characters"
                    required
                  />
                </label>
                {authError ? <p className="mb-4 text-sm text-rose-400">{authError}</p> : null}
                <button
                  type="submit"
                  className="w-full rounded-2xl bg-cyan-500 px-4 py-3 font-semibold text-slate-950 transition hover:bg-cyan-400"
                >
                  {authMode === "signup" ? "Create account" : "Log in"}
                </button>
                <p className="mt-4 text-sm text-slate-400">
                  
                </p>
              </form>
            </motion.section>
          ) : null}

          {activeView === "dashboard" && user ? (
            <motion.section
              key="dashboard"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="flex-1"
            >
              <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Vault dashboard</p>
                  <h2 className="text-3xl font-semibold">Welcome back, {user.email || "friend"}</h2>
                </div>
                <AnimatedButton
                  onClick={startSetup}
                  className="rounded-full bg-cyan-500 px-5 py-3 font-semibold text-slate-950 transition hover:bg-cyan-400"
                >
                  + Secure Password
                </AnimatedButton>
              </div>

              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {vaults.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-white/20 bg-white/10 p-8 text-slate-300 md:col-span-2">
                    <h3 className="text-xl font-semibold text-white">No vaults yet</h3>
                    <p className="mt-2">Create your first secure password vault to begin your quiz-and-pattern flow.</p>
                  </div>
                ) : (
                  vaults.map((vault) => (
                    <div
                      key={vault.id}
                      className="group relative overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70 p-6 shadow-xl transition hover:-translate-y-1 hover:border-cyan-400/60"
                    >
                      <button
                        type="button"
                        onClick={() => openVault(vault)}
                        className="text-left"
                      >
                        <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Vault</p>
                        <h3 className="mt-2 text-xl font-semibold text-white">{vault.vaultName}</h3>
                        <p className="mt-3 text-sm text-slate-400">
                          {vault.questions.length} quiz questions • Pattern lock enabled
                        </p>
                        <p className="mt-3 text-sm text-slate-400">
                          {vault.failedAttempts > 0 ? `${vault.failedAttempts} failed attempt${vault.failedAttempts > 1 ? "s" : ""}` : "Ready to unlock"}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          deleteVault(vault.id);
                        }}
                        className="absolute right-4 top-4 rounded-full border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 transition hover:bg-rose-500/20"
                      >
                        Delete
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.section>
          ) : null}

          {activeView === "setup" ? (
            <motion.section
              key="setup"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="flex-1 rounded-3xl border border-white/10 bg-slate-950/70 p-6 shadow-2xl"
            >
              <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Setup wizard</p>
                  <h2 className="text-3xl font-semibold">Question {setupStep + 1} of 6</h2>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSetupStep((current) => Math.max(0, current - 1))}
                    className="rounded-full border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (setupStep < 5) {
                        setSetupStep((current) => current + 1);
                      }
                    }}
                    className="rounded-full bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
                  >
                    {setupStep < 5 ? "Next" : "Review"}
                  </button>
                </div>
              </div>

              <div className="mb-6 grid gap-6 lg:grid-cols-[1fr_320px]">
                <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
                  <label className="mb-4 block text-sm text-slate-300">
                    Vault name
                    <input
                      value={vaultName}
                      onChange={(event) => setVaultName(event.target.value)}
                      className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 outline-none"
                      placeholder="Example: Gmail"
                    />
                  </label>
                  <label className="mb-4 block text-sm text-slate-300">
                    Question
                    <input
                      value={questionDrafts[setupStep]?.question || ""}
                      onChange={(event) => updateDraft(setupStep, "question", event.target.value)}
                      className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 outline-none"
                      placeholder="Type your question"
                    />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {questionDrafts[setupStep]?.answers.map((answer, answerIndex) => (
                      <label key={`${setupStep}-${answerIndex}`} className="rounded-2xl border border-white/10 bg-slate-900/80 p-3 text-sm text-slate-300">
                        <div className="mb-2 flex items-center justify-between">
                          <span>Answer {answerIndex + 1}</span>
                          <input
                            type="radio"
                            name={`correct-${setupStep}`}
                            checked={questionDrafts[setupStep]?.correctIndex === answerIndex}
                            onChange={() => updateDraft(setupStep, "correctIndex", answerIndex)}
                          />
                        </div>
                        <input
                          value={answer}
                          onChange={(event) => updateAnswer(setupStep, answerIndex, event.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 outline-none"
                          placeholder={`Enter answer ${answerIndex + 1}`}
                        />
                      </label>
                    ))}
                  </div>
                  <p className="mt-3 text-sm text-slate-400">Choose one answer as the true answer for this question.</p>
                </div>

                <div className="space-y-4 rounded-3xl border border-white/10 bg-white/5 p-5">
                  <h3 className="text-xl font-semibold">Pattern lock</h3>
                  <p className="text-sm text-slate-400">Create a pattern with at least 4 dots. Repeat it once to confirm.</p>
                  <div className="grid grid-cols-3 gap-3">
                    {DOTS.map((dot) => {
                      const isSelected = patternDraft.includes(dot) || patternConfirm.includes(dot);
                      return (
                        <button
                          key={dot}
                          type="button"
                          onClick={() => handlePatternDot(dot)}
                          className={`aspect-square rounded-full border ${isSelected ? "border-cyan-400 bg-cyan-400/30" : "border-white/20 bg-slate-900/80"}`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={confirmPattern}
                      className="flex-1 rounded-2xl bg-cyan-500 px-4 py-3 font-semibold text-slate-950 transition hover:bg-cyan-400"
                    >
                      {patternStage === "draw" ? "Set pattern" : "Confirm pattern"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPatternDraft([]);
                        setPatternConfirm([]);
                        setPatternStage("draw");
                      }}
                      className="rounded-2xl border border-white/10 px-4 py-3 text-sm text-slate-300"
                    >
                      Reset
                    </button>
                  </div>
                  <label className="block text-sm text-slate-300">
                    Secret to secure
                    <input
                      value={secret}
                      onChange={(event) => setSecret(event.target.value)}
                      className="mt-2 w-full rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-3 outline-none"
                      placeholder="Enter the password or secret"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={saveVault}
                    className="w-full rounded-2xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-3 font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
                  >
                    Encrypt & Save to Vault
                  </button>
                  {savingStatus ? <p className="text-sm text-slate-400">{savingStatus}</p> : null}
                </div>
              </div>
            </motion.section>
          ) : null}

          {activeView === "unlock" && selectedVault ? (
            <motion.section
              key="unlock"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="flex-1 rounded-3xl border border-white/10 bg-slate-950/70 p-6 shadow-2xl"
            >
              <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Unlocking</p>
                  <h2 className="text-3xl font-semibold">{selectedVault.vaultName}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveView("dashboard")}
                  className="rounded-full border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10 whitespace-nowrap"
                >
                  Back to dashboard
                </button>
              </div>

              {/* Quiz */}
              {unlockState === "quiz" && currentQuestion ? (
                <div className="space-y-6">
                  <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
                    <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Question {unlockIndex + 1} of {selectedVault.questions.length}</p>
                    <h3 className="mt-2 text-2xl font-semibold">{currentQuestion.question}</h3>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {quizOptions.map((answer, idx) => (
                      <AnimatedButton
                        key={`${selectedVault?.id ?? "v"}-${idx}`}
                        onClick={() => void handleAnswerSelect(answer)}
                        className="rounded-2xl border border-white/10 bg-slate-900/80 px-4 py-4 text-left text-lg transition hover:border-cyan-400/60"
                      >
                        {answer}
                      </AnimatedButton>
                    ))}
                  </div>
                  {unlockFeedback ? <p className="text-sm text-rose-400">{unlockFeedback}</p> : null}
                </div>
              ) : null}

              {/* Pattern */}
              {unlockState === "pattern" ? (
                <div className="space-y-6">
                  <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
                    <p className="text-sm uppercase tracking-[0.3em] text-cyan-300">Pattern lock</p>
                    <h3 className="mt-2 text-2xl font-semibold">Draw your pattern to reveal the secret.</h3>
                  </div>
                  <div className="grid max-w-sm grid-cols-3 gap-3">
                    {DOTS.map((dot) => {
                      const isSelected = patternDraft.includes(dot);
                      return (
                        <button
                          key={dot}
                          type="button"
                          onClick={() => {
                            setPatternDraft((current) => {
                              if (current.includes(dot)) {
                                return current;
                              }
                              const next = [...current, dot];
                              if (next.length >= 4) {
                                void handlePatternSubmit(next);
                              }
                              return next;
                            });
                          }}
                          className={`aspect-square rounded-full border ${isSelected ? "border-cyan-400 bg-cyan-400/30" : "border-white/20 bg-slate-900/80"}`}
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPatternDraft([]);
                      setUnlockFeedback(null);
                    }}
                    className="rounded-full border border-white/10 px-4 py-2 text-sm text-slate-200"
                  >
                    Clear pattern
                  </button>
                  {unlockFeedback ? <p className="text-sm text-rose-400">{unlockFeedback}</p> : null}
                </div>
              ) : null}

              {/* Revealed */}
              {unlockState === "revealed" && revealedSecret ? (
                <div className="space-y-6">
                  <div className={`rounded-3xl border p-5 ${isDecoy ? "border-rose-400/30 bg-rose-500/10" : "border-emerald-400/30 bg-emerald-500/10"}`}>
                    <p className="text-sm uppercase tracking-[0.3em] text-emerald-300">{isDecoy ? "Decoy secret" : "Secret revealed"}</p>
                    <h3 className="mt-2 text-2xl font-semibold">
                      {isDecoy ? "This is a decoy. The real vault stays locked." : "Your secret is ready to copy."}
                    </h3>
                    <p className="mt-4 break-all rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-lg text-slate-100">{revealedSecret}</p>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <AnimatedButton
                      type="button"
                      onClick={() => void navigator.clipboard.writeText(revealedSecret)}
                      className="rounded-full bg-cyan-500 px-4 py-2 font-semibold text-slate-950"
                    >
                      Copy to clipboard
                    </AnimatedButton>
                    <button
                      type="button"
                      onClick={() => setActiveView("dashboard")}
                      className="rounded-full border border-white/10 px-4 py-2 text-sm text-slate-200"
                    >
                      Return to dashboard
                    </button>
                  </div>
                  <p className="text-sm text-slate-400">This secret will auto-hide in {countdown}s.</p>
                </div>
              ) : null}
            </motion.section>
          ) : null}
        </AnimatePresence>
      </div>
      <footer className="mt-10 border-t border-white/10 pt-6 text-center text-sm text-slate-500">
        © 93. All rights reserved.
      </footer>
      <Confetti fire={fireConfetti} />
      <Toasts toasts={toasts} />
    </main>
  );
}

// Global UI helpers mounted by the page via client-side state

