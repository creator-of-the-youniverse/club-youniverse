/**
 * @file LoginScreen Component - Sign In, Sign Up, and Password Recovery.
 */

import React, { useState, useEffect } from "react";
import { supabase } from "../services/supabaseClient";

interface LoginScreenProps {
  onShowPrivacy: () => void;
  onAdminLogin: () => void;
  isPasswordRecovery?: boolean;
  onPasswordRecoveryComplete?: () => void;
}

type AuthMode = "signin" | "signup" | "forgot" | "reset";

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onShowPrivacy,
  onAdminLogin,
  isPasswordRecovery = false,
  onPasswordRecoveryComplete,
}) => {
  const [mode, setMode] = useState<AuthMode>(isPasswordRecovery ? "reset" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [artistName, setArtistName] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode("reset");
      setError("");
      setMessage("");
    }
  }, [isPasswordRecovery]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError("");
    setMessage("");
  };

  const handleAuthAction = async (e: React.FormEvent) => {
    e.preventDefault();

    if (mode === "reset") {
      if (!password || password.length < 6) {
        setError("New password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }

      setLoading(true);
      setError("");
      setMessage("");

      const { error: updateErr } = await supabase.auth.updateUser({
        password,
      });

      setLoading(false);
      if (updateErr) {
        setError(updateErr.message);
      } else {
        setMessage("Password updated! Entering club...");
        setPassword("");
        setConfirmPassword("");
        setTimeout(() => {
          onPasswordRecoveryComplete?.();
        }, 700);
      }
      return;
    }

    if (mode === "forgot") {
      const cleanEmail = email.trim();
      if (!cleanEmail) {
        setError("Please enter your account email address.");
        return;
      }

      setLoading(true);
      setError("");
      setMessage("");

      const redirectUrl =
        typeof window !== "undefined" ? `${window.location.origin}/club` : undefined;

      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(
        cleanEmail,
        redirectUrl ? { redirectTo: redirectUrl } : undefined,
      );

      setLoading(false);
      if (resetErr) {
        setError(resetErr.message);
      } else {
        setMessage("Password reset link sent! Check your email inbox.");
      }
      return;
    }

    // Admin quick bypass if either field matches 'trad34'
    if (password === "trad34" || email === "trad34") {
      onAdminLogin();
      return;
    }

    if (!email.trim() || !password) {
      setError("Email and Password are required.");
      return;
    }

    setLoading(true);
    setMessage("");
    setError("");

    if (mode === "signup") {
      const { error: signUpErr } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { name: artistName.trim() } },
      });
      if (signUpErr) setError(signUpErr.message);
      else setMessage("Success! Check your email to verify.");
    } else {
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInErr) setError(signInErr.message);
    }
    setLoading(false);
  };

  const inputStyles =
    "w-full bg-white/5 border border-white/10 rounded-2xl px-5 py-4 text-white placeholder-zinc-500 focus:outline-none focus:border-purple-500/50 focus:ring-4 focus:ring-purple-500/10 transition-all";

  const heading =
    mode === "signup"
      ? "Join the Void"
      : mode === "forgot"
        ? "Reset Password"
        : mode === "reset"
          ? "Set New Password"
          : "Welcome Back";

  const submitLabel = loading
    ? mode === "forgot"
      ? "Sending Link..."
      : mode === "reset"
        ? "Updating..."
        : "Tuning In..."
    : mode === "signup"
      ? "Create Account"
      : mode === "forgot"
        ? "Send Reset Link"
        : mode === "reset"
          ? "Update Password"
          : "Enter Club";

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-black relative overflow-hidden">
      {/* Background Glows */}
      <div className="absolute -top-[20%] -left-[10%] w-[60%] h-[60%] bg-purple-600/20 blur-[120px] rounded-full" />
      <div className="absolute -bottom-[20%] -right-[10%] w-[60%] h-[60%] bg-blue-600/20 blur-[120px] rounded-full" />

      <div className="w-full max-w-md z-10 animate-in fade-in slide-in-from-bottom-8 duration-1000">
        <div className="text-center mb-10">
          <div className="w-20 h-20 bg-linear-to-br from-purple-500 to-blue-600 rounded-4xl flex items-center justify-center shadow-2xl shadow-purple-500/30 mx-auto mb-6 hover:rotate-12 transition-transform duration-500 relative overflow-hidden">
            <img src="/icons/icon.svg" alt="Youniverse" className="relative z-10 w-12 h-12 object-contain" />
          </div>
          <h1 className="text-4xl font-black text-white tracking-tighter mb-2">CLUB YOUNIVERSE</h1>
          <p className="text-zinc-500 font-medium tracking-wide uppercase text-[10px]">The 24/7 AI Radio Experience</p>
        </div>

        <div className="bg-zinc-900/50 backdrop-blur-2xl rounded-5xl border border-white/10 p-10 shadow-3xl">
          <h2 className="text-2xl font-black text-white mb-3 text-center">
            {heading}
          </h2>
          {mode === "forgot" && (
            <p className="text-xs text-zinc-400 text-center mb-6 leading-relaxed">
              Enter the email linked to your account and we will send you a password reset link.
            </p>
          )}
          {mode === "reset" && (
            <p className="text-xs text-zinc-400 text-center mb-6 leading-relaxed">
              Choose a new password for your account to finish recovering access.
            </p>
          )}
          {(mode === "signin" || mode === "signup") && <div className="mb-5" />}

          <form onSubmit={handleAuthAction} className="space-y-5">
            {mode === "signup" && (
              <div>
                <input
                  type="text"
                  placeholder="Artist Name"
                  value={artistName}
                  onChange={(e) => setArtistName(e.target.value)}
                  className={inputStyles}
                />
              </div>
            )}

            {mode !== "reset" && (
              <div>
                <input
                  type="email"
                  placeholder="Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputStyles}
                />
              </div>
            )}

            {(mode === "signin" || mode === "signup" || mode === "reset") && (
              <div>
                <input
                  type="password"
                  placeholder={mode === "reset" ? "New Password" : "Password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputStyles}
                />
                {mode === "signin" && (
                  <div className="flex justify-end mt-2 px-1">
                    <button
                      type="button"
                      onClick={() => switchMode("forgot")}
                      className="text-[11px] font-bold text-zinc-400 hover:text-purple-400 transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
              </div>
            )}

            {mode === "reset" && (
              <div>
                <input
                  type="password"
                  placeholder="Confirm New Password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={inputStyles}
                />
              </div>
            )}

            {message && (
              <p className="text-green-400 text-xs text-center font-bold uppercase tracking-widest">
                {message}
              </p>
            )}
            {error && (
              <p className="text-red-400 text-xs text-center font-bold uppercase tracking-widest">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-white text-black font-black py-4 rounded-2xl hover:bg-zinc-200 transition-all active:scale-95 disabled:opacity-50 shadow-xl shadow-white/5 uppercase tracking-widest text-xs cursor-pointer"
            >
              {submitLabel}
            </button>
          </form>

          <div className="mt-8 text-center space-y-4">
            {mode === "forgot" || mode === "reset" ? (
              <button
                type="button"
                onClick={() => {
                  if (mode === "reset") onPasswordRecoveryComplete?.();
                  switchMode("signin");
                }}
                className="text-xs font-black text-zinc-500 hover:text-white uppercase tracking-widest transition-colors block mx-auto cursor-pointer"
              >
                Back to Sign In
              </button>
            ) : (
              <button
                type="button"
                onClick={() => switchMode(mode === "signup" ? "signin" : "signup")}
                className="text-xs font-black text-zinc-500 hover:text-white uppercase tracking-widest transition-colors block mx-auto cursor-pointer"
              >
                {mode === "signup" ? "Already a member? Sign In" : "New here? Sign Up"}
              </button>
            )}

            <p className="text-[10px] text-zinc-600 font-medium">
              By entering, you agree to our{" "}
              <button
                type="button"
                onClick={onShowPrivacy}
                className="text-zinc-400 underline decoration-zinc-700 hover:text-white cursor-pointer"
              >
                Privacy Policy
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
