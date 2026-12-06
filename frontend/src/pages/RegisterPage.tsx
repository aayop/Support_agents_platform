import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Language } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { roleHome } from "../auth/roles";
import { Button } from "../components/Button";
import { ErrorNotice } from "../components/Notice";
import { TextField } from "../components/TextField";
import { describeError } from "../lib/errors";
import { AuthLayout } from "./AuthLayout";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Errors {
  full_name?: string;
  email?: string;
  password?: string;
}

/** Mêmes règles que le serveur : le serveur reste l'autorité, ceci évite seulement un aller-retour inutile. */
export function validateRegistration(values: { full_name: string; email: string; password: string }): Errors {
  const errors: Errors = {};
  if (values.full_name.trim().length < 2) errors.full_name = "Saisissez votre nom (2 caractères minimum).";
  if (!EMAIL_PATTERN.test(values.email.trim())) errors.email = "Saisissez une adresse email valide.";
  const { password } = values;
  if (password.length < 10 || !/[A-Za-zÀ-ÿ]/.test(password) || !/\d/.test(password)) {
    errors.password = "Le mot de passe doit contenir au moins 10 caractères, avec une lettre et un chiffre.";
  }
  return errors;
}

const LANGUAGES: { value: Language; label: string }[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
  { value: "ar", label: "العربية" },
];

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [language, setLanguage] = useState<Language>("fr");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const found = validateRegistration({ full_name: fullName, email, password });
    setErrors(found);
    if (Object.keys(found).length) return;

    setPending(true);
    try {
      const user = await register({ full_name: fullName.trim(), email: email.trim(), password, language });
      navigate(roleHome(user.role), { replace: true });
    } catch (error) {
      const view = describeError(error);
      setFormError(view.message);
      const fieldErrors: Errors = {};
      view.fields?.forEach((issue) => {
        if (issue.field === "email" || issue.field === "password" || issue.field === "full_name") {
          fieldErrors[issue.field] = issue.message;
        }
      });
      setErrors(fieldErrors);
      setPending(false);
    }
  }

  return (
    <AuthLayout
      title="Créer un compte"
      footer={
        <>
          Vous avez déjà un compte ?{" "}
          <Link to="/login" className="font-bold text-brand-700 underline underline-offset-4">
            Se connecter
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {formError && <ErrorNotice>{formError}</ErrorNotice>}
        <TextField
          label="Nom complet"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          error={errors.full_name}
        />
        <TextField
          label="Adresse email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <TextField
          label="Mot de passe"
          type="password"
          autoComplete="new-password"
          hint="10 caractères minimum, avec au moins une lettre et un chiffre."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <div>
          <label htmlFor="language" className="mb-1.5 block font-bold">
            Langue des réponses
          </label>
          <select
            id="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
            className="h-11 w-full rounded-control border border-ink-20 bg-white px-3 hover:border-ink-40"
          >
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Création du compte…" : "Créer mon compte"}
        </Button>
      </form>
    </AuthLayout>
  );
}
