import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { canAccessPath, roleHome } from "../auth/roles";
import { Button } from "../components/Button";
import { ErrorNotice } from "../components/Notice";
import { TextField } from "../components/TextField";
import { describeError } from "../lib/errors";
import { AuthLayout } from "./AuthLayout";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname: string } } | null)?.from?.pathname;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const next: typeof errors = {};
    if (!EMAIL_PATTERN.test(email.trim())) next.email = "Saisissez une adresse email valide.";
    if (!password) next.password = "Saisissez votre mot de passe.";
    setErrors(next);
    if (Object.keys(next).length) return;

    setPending(true);
    try {
      const user = await login(email.trim(), password);
      // On ne ramène à la page d'avant que si le compte qui se connecte y a droit :
      // après une déconnexion, un autre rôle ne doit pas tomber sur « accès refusé ».
      const target = from && from !== "/login" && canAccessPath(user.role, from) ? from : roleHome(user.role);
      navigate(target, { replace: true });
    } catch (error) {
      setFormError(describeError(error).message);
      setPending(false);
    }
  }

  return (
    <AuthLayout
      title="Connexion"
      footer={
        <>
          Pas encore de compte ?{" "}
          <Link to="/register" className="font-bold text-brand-700 underline underline-offset-4">
            Créer un compte
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {formError && <ErrorNotice>{formError}</ErrorNotice>}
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
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
        />
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? "Connexion en cours…" : "Se connecter"}
        </Button>
      </form>
    </AuthLayout>
  );
}
