import { useState } from 'react';
import { X } from 'lucide-react';
import { manageStaff } from '@/lib/staffAdmin';

type Props = { userId: string; name: string; email: string; onClose: () => void; onSaved: () => void };

export function EditStaffDialog({ userId, name, email, onClose, onSaved }: Props) {
  const [displayName, setDisplayName] = useState(name);
  const [newEmail, setNewEmail] = useState(email);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!displayName.trim()) { setError('Escribe el nombre.'); return; }
    if (password && password.length < 6) { setError('La nueva contraseña debe tener mínimo 6 caracteres.'); return; }
    setBusy(true);
    const extra: Record<string, string> = { display_name: displayName.trim() };
    if (newEmail.trim() && newEmail.trim().toLowerCase() !== email.toLowerCase()) extra.email = newEmail.trim();
    if (password) extra.password = password;
    const failure = await manageStaff('update', userId, extra);
    setBusy(false);
    if (failure) { setError(failure); return; }
    onSaved();
  };

  return (
    <div className="team-dialog-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <section className="team-dialog" role="dialog" aria-modal="true" aria-label="Editar usuario" onClick={(event: React.MouseEvent<HTMLElement>) => event.stopPropagation()}>
        <div className="team-dialog-heading">
          <div><p className="eyebrow">Equipo</p><h2>Editar usuario</h2></div>
          <button className="icon-button" type="button" aria-label="Cerrar" onClick={onClose} disabled={busy}><X size={17} /></button>
        </div>
        <form className="team-form" noValidate onSubmit={(event: React.FormEvent<HTMLFormElement>) => void submit(event)}>
          <label>Nombre<input value={displayName} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDisplayName(e.target.value)} /></label>
          <label>Correo electrónico<input type="email" value={newEmail} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewEmail(e.target.value)} /></label>
          <label>Nueva contraseña (déjala vacía para no cambiarla)<input type="password" value={password} maxLength={72} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} autoComplete="new-password" /></label>
          {error && <p className="auth-feedback error" role="alert">{error}</p>}
          <div className="team-dialog-actions">
            <button className="outline-button" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Guardando…' : 'Guardar cambios'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
