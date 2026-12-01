"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { accountStepPath, safeReturnPath } from "@/lib/safe-return-path";
import { normalizeStudentPhone } from "@/lib/student-phone";
import { studentLoginFailure } from "@/lib/student-login-error";
import { StudentLawUpdateNotices } from "@/components/student-law-update-notices";

type PublicProfile = { id: string; nome_publico: string };
type Mode = "login" | "signup" | "forgot" | "profile" | "recover" | "firstAccess";

export function validatePublicName(value: string) {
  return /^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,48}[\p{L}\p{N}]$/u.test(value.trim());
}

export function StudentAccount() {
  const params = useSearchParams();
  const returnPath = safeReturnPath(params.get("retorno"));
  const freeStudyFlow = params.get("gratis") === "1";
  const initialMode: Mode = params.get("primeiro-acesso") === "1"
    ? "firstAccess"
    : params.get("recuperar") === "1"
    ? "recover"
    : params.get("modo") === "cadastro" ? "signup" : "login";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [passwordFormOpen, setPasswordFormOpen] = useState(false);

  useEffect(() => {
    async function load() {
      const { data } = await supabase.auth.getUser();
      if (data.user) {
        await vincularAluno();
        setEmail(data.user.email ?? "");
        const session = await supabase.auth.getSession();
        const studentProfile = await fetch("/api/aluno/perfil", { headers: { Authorization: `Bearer ${session.data.session?.access_token ?? ""}` } });
        if (studentProfile.ok) { const details = await studentProfile.json() as { nome?: string | null; telefone?: string | null }; setFullName(details.nome ?? ""); setPhone(details.telefone ?? ""); }
        if (await needsProvisionalPasswordChange()) {
          setMode("firstAccess");
          setLoading(false);
          return;
        }
        if (initialMode !== "recover" && params.has("retorno")) {
          window.location.assign(returnPath);
          return;
        }
        const result = await supabase.from("perfis_publicos").select("id,nome_publico").eq("id", data.user.id).maybeSingle();
        setProfile(result.data as PublicProfile | null);
        if (initialMode !== "recover") setMode("profile");
      } else if (initialMode === "firstAccess") {
        setMode("login");
      }
      setLoading(false);
    }
    void load();
  }, [initialMode, params, returnPath]);

  async function vincularAluno() {
    const { data } = await supabase.auth.getSession();
    if (!data.session?.access_token) return;
    await fetch("/api/aluno/vincular", { method: "POST", headers: { Authorization: `Bearer ${data.session.access_token}` } });
  }

  async function registrarAcesso(accessToken?: string) {
    const token = accessToken ?? (await supabase.auth.getSession()).data.session?.access_token;
    if (!token) return false;
    const response = await fetch("/api/aluno/acesso", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    return response.ok;
  }

  async function needsProvisionalPasswordChange() {
    const { data } = await supabase.auth.getSession();
    if (!data.session?.access_token) return false;
    const response = await fetch("/api/aluno/acesso-provisorio", { headers: { Authorization: `Bearer ${data.session.access_token}` } });
    if (!response.ok) return false;
    const result = await response.json() as { deve_trocar_senha?: boolean };
    return result.deve_trocar_senha === true;
  }

  async function completePasswordChange(password: string) {
    const { data } = await supabase.auth.getSession();
    return fetch("/api/aluno/acesso-provisorio", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
      body: JSON.stringify({ password }),
    });
  }

  async function authenticate(formData: FormData) {
    setPending(true); setMessage("");
    const authEmail = String(formData.get("email") ?? "").trim().toLowerCase();
    const password = String(formData.get("password") ?? "");
    const formMode = String(formData.get("form_mode") ?? mode);
    try {
      if (formMode === "login") {
        const { data, error } = await supabase.auth.signInWithPassword({ email: authEmail, password });
        if (error) { setMessage(studentLoginFailure(error).message); return; }
        await vincularAluno();
        await registrarAcesso(data.session?.access_token);
        if (await needsProvisionalPasswordChange()) {
          window.location.assign(accountStepPath("primeiro-acesso", returnPath));
          return;
        }
        window.location.assign(returnPath);
        return;
      }
      const fullName = String(formData.get("nome") ?? "").trim();
      const publicName = String(formData.get("public_name") ?? "").trim();
      const phone = normalizeStudentPhone(String(formData.get("telefone") ?? ""));
      if (!fullName) { setMessage("Informe seu nome completo."); return; }
      if (fullName.length > 300) { setMessage("Nome completo excede o limite permitido."); return; }
      if (!phone) { setMessage("Informe seu telefone/WhatsApp para continuar."); return; }
      if (publicName && !validatePublicName(publicName)) {
        setMessage("Use um nome público de 3 a 50 caracteres, sem símbolos especiais."); return;
      }
      const preflight = await fetch("/api/aluno/verificar-cadastro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: authEmail }),
      });
      const preflightResult = await preflight.json().catch(() => ({})) as { exists?: boolean };
      if (!preflight.ok) {
        setMessage("Não foi possível verificar este e-mail agora. Tente novamente."); return;
      }
      if (preflightResult.exists) {
        setMessage("Já existe uma conta com este e-mail. Entre com sua senha ou use 'Esqueci minha senha'."); return;
      }
      const { data, error } = await supabase.auth.signUp({
        email: authEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}${returnPath}`,
          data: { nome: fullName, nome_publico: publicName || undefined, telefone: phone },
        },
      });
      if (error) {
        setMessage(/nome público|nome publico/i.test(error.message) ? "Esse nome público já está em uso. Escolha outro." : "Não foi possível criar a conta. O e-mail pode já estar em uso.");
        return;
      }
      if (data.session && data.user) {
        await vincularAluno();
        await registrarAcesso(data.session.access_token);
        if (params.has("retorno")) {
          if (await needsProvisionalPasswordChange()) {
            window.location.assign(accountStepPath("primeiro-acesso", returnPath));
          } else {
            window.location.assign(returnPath);
          }
          return;
        }
        const profileResult = await supabase
          .from("perfis_publicos")
          .select("id,nome_publico")
          .eq("id", data.user.id)
          .maybeSingle();
        setEmail(data.user.email ?? authEmail);
        setProfile((profileResult.data as PublicProfile | null) ?? {
          id: data.user.id,
          nome_publico: publicName || "",
        });
        setMode("profile");
        setMessage("Conta criada com sucesso. Você já está conectado.");
        return;
      }
      setMessage("Confira seu e-mail para confirmar o cadastro. Se este e-mail já tiver uma conta, entre ou recupere a senha.");
    } finally { setPending(false); }
  }

  async function signInWithGoogle() {
    setPending(true);
    setMessage("");
    const callback = new URL("/conta", window.location.origin);
    callback.searchParams.set("modo", "login");
    callback.searchParams.set("retorno", returnPath);
    if (freeStudyFlow) callback.searchParams.set("gratis", "1");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback.toString() },
    });
    if (error) {
      setMessage("Não foi possível iniciar a entrada com Google. Tente novamente.");
      setPending(false);
    }
  }

  async function sendRecovery(formData: FormData) {
    setPending(true); setMessage("");
    const authEmail = String(formData.get("email") ?? "").trim().toLowerCase();
    const { error } = await supabase.auth.resetPasswordForEmail(authEmail, {
      redirectTo: `${window.location.origin}${accountStepPath("recuperar", returnPath)}`,
    });
    setMessage(error ? "Não foi possível enviar o link agora." : "Se o e-mail estiver cadastrado, você receberá um link de recuperação.");
    setPending(false);
  }

  async function updatePassword(formData: FormData) {
    setPending(true); setMessage("");
    const password = String(formData.get("password") ?? "");
    const confirmation = String(formData.get("confirmation") ?? "");
    if (password.length < 8 || password !== confirmation) {
      setMessage("As senhas devem coincidir e ter pelo menos 8 caracteres."); setPending(false); return;
    }
    const completion = await completePasswordChange(password);
    if (!completion.ok) {
      setMessage("Não foi possível concluir a recuperação. Tente novamente.");
      setPending(false);
      return;
    }
    if (params.has("retorno")) {
      window.location.assign(returnPath);
      return;
    }
    setMessage("Senha alterada. Você já pode continuar.");
    setPending(false);
  }

  async function updateAuthenticatedPassword(formData: FormData) {
    setPending(true); setMessage("");
    const password = String(formData.get("password") ?? "");
    const confirmation = String(formData.get("confirmation") ?? "");
    if (password.length < 8 || password !== confirmation) {
      setMessage("As senhas devem coincidir e ter pelo menos 8 caracteres."); setPending(false); return;
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setMessage("Não foi possível alterar a senha com a sessão atual.");
    } else {
      setPasswordFormOpen(false);
      setMessage("Senha alterada com segurança.");
    }
    setPending(false);
  }

  async function updateProvisionalPassword(formData: FormData) {
    setPending(true); setMessage("");
    const password = String(formData.get("password") ?? "");
    const confirmation = String(formData.get("confirmation") ?? "");
    if (password.length < 8 || password !== confirmation) {
      setMessage("As senhas devem coincidir e ter pelo menos 8 caracteres."); setPending(false); return;
    }
    const response = await completePasswordChange(password);
    if (!response.ok) {
      setMessage("Não foi possível concluir o primeiro acesso. Tente novamente."); setPending(false); return;
    }
    window.location.assign(returnPath);
  }

  async function signOut() {
    setPending(true); setMessage("");
    const { error } = await supabase.auth.signOut();
    if (error) {
      setMessage("Não foi possível sair agora.");
      setPending(false);
      return;
    }
    window.location.assign("/");
  }

  async function saveProfile(formData: FormData) {
    if (!profile) return;
    const publicName = String(formData.get("public_name") ?? "").trim();
    if (publicName && !validatePublicName(publicName)) { setMessage("Revise o nome público."); return; }
    const name = String(formData.get("nome") ?? "").trim();
    if (name.length > 300) { setMessage("Nome completo excede o limite permitido."); return; }
    setPending(true);
    const phoneRaw = String(formData.get("telefone") ?? "").trim();
    const phoneValue = phoneRaw ? normalizeStudentPhone(phoneRaw) : null;
    if (phoneRaw && !phoneValue) { setMessage("Informe um telefone/WhatsApp brasileiro válido."); return; }
    const { data: session } = await supabase.auth.getSession();
    const profileResult = await fetch("/api/aluno/perfil", { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.session?.access_token ?? ""}` }, body: JSON.stringify({ nome: name || null, telefone: phoneValue || null, nome_publico: publicName || null }) });
    const saved = await profileResult.json().catch(() => ({})) as { nome?: string | null; telefone?: string | null; nome_publico?: string; error?: string };
    if (profileResult.ok) { setProfile({ ...profile, nome_publico: saved.nome_publico ?? publicName }); setFullName(saved.nome ?? name); setPhone(saved.telefone ?? phoneValue ?? ""); window.dispatchEvent(new Event("student-profile-updated")); }
    setMessage(profileResult.ok ? "Perfil atualizado." : saved.error || "Não foi possível salvar seu perfil.");
    setPending(false);
  }

  if (loading) return <p className="text-slate-600">Carregando sua conta…</p>;

  if (mode === "recover") return <AccountCard title="Definir nova senha" description="Escolha uma nova senha para sua conta."><form action={updatePassword} className="space-y-4"><Field label="Nova senha" name="password" type="password" minLength={8} /><Field label="Confirmar senha" name="confirmation" type="password" minLength={8} /><PrimaryButton pending={pending}>Salvar nova senha</PrimaryButton>{message ? <Status>{message}</Status> : null}</form></AccountCard>;

  if (mode === "firstAccess") return <AccountCard title="Crie sua nova senha" description="Para proteger sua conta, defina uma senha pessoal antes de continuar."><form action={updateProvisionalPassword} className="space-y-4"><Field label="Nova senha" name="password" type="password" minLength={8} autoComplete="new-password" /><Field label="Confirmar nova senha" name="confirmation" type="password" minLength={8} autoComplete="new-password" /><PrimaryButton pending={pending}>Salvar nova senha</PrimaryButton>{message ? <Status>{message}</Status> : null}</form></AccountCard>;

  if (mode === "profile" && profile) return <div className="space-y-6">
    <AccountCard title="Seu perfil na comunidade" description="Somente o nome público aparece nos comentários. Seu e-mail nunca é exibido publicamente.">
      <form action={saveProfile} className="space-y-4">
        <Field label="Nome completo" name="nome" defaultValue={fullName} hint="Nome administrativo associado à sua conta." required={false} />
        <Field label="Nome público" name="public_name" defaultValue={profile.nome_publico} hint="Nome exibido para outras pessoas na plataforma." />
        <Field label="Telefone / WhatsApp" name="telefone" defaultValue={phone} placeholder="(00) 00000-0000" />
        <p className="text-sm text-slate-500">E-mail de acesso: {email}<br />Precisa alterar seu e-mail? Entre em contato com nossa equipe.</p>
        <PrimaryButton pending={pending}>Salvar perfil</PrimaryButton>
      </form>
    </AccountCard>
    <AccountCard title="Conta" description="Gerencie com segurança a senha e a sessão da sua conta.">
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => { setPasswordFormOpen((open) => !open); setMessage(""); }} className="rounded-xl border border-blue-300 px-5 py-3 font-bold text-blue-800">Alterar senha</button>
        <button type="button" disabled={pending} onClick={() => void signOut()} className="rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-700 disabled:opacity-60">Sair</button>
      </div>
      {passwordFormOpen ? <form action={updateAuthenticatedPassword} className="mt-5 space-y-4">
        <Field label="Nova senha" name="password" type="password" minLength={8} autoComplete="new-password" />
        <Field label="Confirmar nova senha" name="confirmation" type="password" minLength={8} autoComplete="new-password" />
        <PrimaryButton pending={pending}>Salvar nova senha</PrimaryButton>
      </form> : null}
      {message ? <Status>{message}</Status> : null}
    </AccountCard>
    <StudentLawUpdateNotices />
  </div>;

  if (mode === "forgot") return <AccountCard title="Recuperar senha" description="Enviaremos um link seguro para o e-mail cadastrado."><form action={sendRecovery} className="space-y-4"><Field label="E-mail" name="email" type="email" /><PrimaryButton pending={pending}>Enviar link de recuperação</PrimaryButton>{message ? <Status>{message}</Status> : null}</form><button type="button" onClick={() => { setMode("login"); setMessage(""); }} className="mt-5 font-bold text-blue-700 hover:underline">← Voltar ao login</button></AccountCard>;

  return <AccountCard title={mode === "signup" ? "Criar conta" : "Entrar na sua conta"} description={freeStudyFlow ? "Entre ou crie sua conta para estudar gratuitamente." : mode === "signup" ? "Crie sua conta para acessar a plataforma." : "Informe seus dados de acesso para continuar."}><form action={authenticate} className="space-y-4"><input type="hidden" name="form_mode" value={mode === "signup" ? "signup" : "login"} />{mode === "signup" ? <><Field label="Nome completo" name="nome" placeholder="Ex.: Gustavo Santos" /><Field label="Nome público (opcional)" name="public_name" placeholder="Ex.: Gustavo" hint="É o nome que poderá aparecer para outras pessoas na plataforma. Se deixar em branco, criaremos um nome automaticamente." required={false} /><Field label="Telefone / WhatsApp" name="telefone" placeholder="(00) 00000-0000" /></> : null}<Field label="E-mail" name="email" type="email" /><Field label="Senha" name="password" type="password" minLength={8} /><PrimaryButton pending={pending}>{mode === "signup" ? "Criar conta" : "Entrar"}</PrimaryButton>{message ? <Status>{message}</Status> : null}</form><div className="my-5 flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-slate-400"><span className="h-px flex-1 bg-slate-200" />ou<span className="h-px flex-1 bg-slate-200" /></div><button type="button" disabled={pending} onClick={() => void signInWithGoogle()} className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-5 font-black text-slate-700 shadow-sm transition hover:border-blue-300 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"><span aria-hidden="true" className="text-lg">G</span>Entrar com Google</button><div className="mt-5 flex flex-wrap gap-5 text-sm">{mode === "login" ? <button type="button" onClick={() => { setMode("signup"); setMessage(""); }} className="font-bold text-blue-700 hover:underline">Criar uma conta</button> : <button type="button" onClick={() => { setMode("login"); setMessage(""); }} className="font-bold text-blue-700 hover:underline">Já tenho uma conta</button>}{mode === "login" ? <button type="button" onClick={() => { setMode("forgot"); setMessage(""); }} className="font-bold text-slate-600 hover:text-blue-700 hover:underline">Esqueci minha senha</button> : null}</div></AccountCard>;
}

function AccountCard({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <div className="space-y-6"><div><h1 className="text-3xl font-black text-[#062a5f]">{title}</h1><p className="mt-2 text-slate-600">{description}</p></div><div className="rounded-2xl border border-blue-100 bg-white p-6 shadow-sm">{children}</div></div>;
}

function Field({ label, name, type = "text", minLength, defaultValue, placeholder, autoComplete, hint, required = true }: { label: string; name: string; type?: string; minLength?: number; defaultValue?: string; placeholder?: string; autoComplete?: string; hint?: string; required?: boolean }) {
  return <label className="block text-sm font-bold text-slate-700">{label}{hint ? <small className="mt-1 block font-normal text-slate-500">{hint}</small> : null}<input name={name} type={type} minLength={minLength} defaultValue={defaultValue} placeholder={placeholder} autoComplete={autoComplete ?? (type === "password" ? "current-password" : undefined)} required={required} className="mt-1 h-12 w-full rounded-xl border border-slate-300 px-4 font-normal outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200" /></label>;
}

function PrimaryButton({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return <button disabled={pending} className="rounded-xl bg-blue-700 px-5 py-3 font-black text-white disabled:opacity-60">{pending ? "Aguarde…" : children}</button>;
}

function Status({ children }: { children: React.ReactNode }) { return <p role="status" className="text-sm font-bold text-blue-700">{children}</p>; }
