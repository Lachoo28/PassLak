"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";

export function AnimatedButton({ children, className = "", onClick, ...props }: any) {
  return (
    <motion.button
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      onClick={onClick}
      className={className}
      {...props}
    >
      {children}
    </motion.button>
  );
}

export function Confetti({ fire = false }: { fire?: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!fire || !containerRef.current) return;
    const container = containerRef.current;
    const pieces: HTMLDivElement[] = [];
    const colors = ["#60a5fa", "#34d399", "#f472b6", "#fbbf24", "#a78bfa"];

    for (let i = 0; i < 36; i++) {
      const el = document.createElement("div");
      const size = Math.random() * 10 + 6;
      el.style.position = "absolute";
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.left = `${50 + (Math.random() - 0.5) * 40}%`;
      el.style.top = `${40 + (Math.random() - 0.5) * 20}%`;
      el.style.background = colors[Math.floor(Math.random() * colors.length)];
      el.style.borderRadius = `${Math.random() > 0.5 ? "3px" : "50%"}`;
      el.style.opacity = "1";
      el.style.zIndex = "9999";
      el.style.pointerEvents = "none";

      const rotate = Math.random() * 360;
      el.animate(
        [
          { transform: `translateY(0px) rotate(${rotate}deg)`, opacity: 1 },
          { transform: `translateY(${100 + Math.random() * 120}px) rotate(${rotate + 360}deg)`, opacity: 0 },
        ],
        {
          duration: 1400 + Math.random() * 800,
          easing: "cubic-bezier(.17,.67,.2,1)",
          fill: "forwards",
        }
      );

      container.appendChild(el);
      pieces.push(el);

      setTimeout(() => {
        try {
          el.remove();
        } catch {}
      }, 2500);
    }

    return () => {
      pieces.forEach((p) => p.remove());
    };
  }, [fire]);

  return <div ref={containerRef} className="pointer-events-none fixed inset-0 z-50" />;
}

type Toast = { id: string; text: string; type?: "info" | "success" | "error" };

export function useToast() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  function push(text: string, type: Toast["type"] = "info") {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, type }]);
    setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 4000);
  }
  return { toasts, push } as const;
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="fixed right-4 top-6 z-50 flex flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`max-w-xs rounded-md px-4 py-2 text-sm shadow-lg transition-opacity ${
            toast.type === "success" ? "bg-emerald-500 text-white" : toast.type === "error" ? "bg-rose-500 text-white" : "bg-slate-800 text-white"
          }`}
        >
          {toast.text}
        </div>
      ))}
    </div>
  );
}

export default null;
