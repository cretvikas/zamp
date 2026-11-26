"use client";
import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/overlays";

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  const flip = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("vg-theme", next ? "dark" : "light"); } catch {}
  };
  return (
    <Tooltip label={dark ? "Switch to light" : "Switch to dark"}>
      <Button variant="ghost" size="icon" onClick={flip} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
        {dark ? <Sun /> : <Moon />}
      </Button>
    </Tooltip>
  );
}
