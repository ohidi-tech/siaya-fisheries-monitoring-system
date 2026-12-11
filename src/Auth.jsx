import { useState } from 'react';

const requestJson = async (url, options) => {
  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Server returned ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
};

const panelStyle = {
  background: 'white',
  borderRadius: '16px',
  boxShadow: '0 20px 60px rgba(15, 23, 42, 0.12)',
  padding: '30px',
};

const inputStyle = {
  display: 'block',
  width: '100%',
  marginTop: '6px',
  padding: '12px',
  border: '1px solid #cbd5e1',
  borderRadius: '8px',
  font: 'inherit',
};

const buttonStyle = {
  padding: '11px 16px',
  border: 'none',
  borderRadius: '8px',
  background: '#1d4ed8',
  color: 'white',
  fontWeight: '700',
  cursor: 'pointer',
};

export function LoginPage({ setupRequired, setupError, onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      await onLogin({ username, password });
    } catch (loginError) {
      setError(loginError.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '20px', background: 'linear-gradient(135deg,#eff6ff,#f8fafc 55%,#ecfdf5)' }}>
      <section style={{ ...panelStyle, width: 'min(100%,440px)' }}>
        <div className="auth-brand-lockup">
          <img className="auth-brand-logo" src="/siaya-county-logo-cropped.png" alt="Siaya County Government logo" />
          <div>
            <p className="auth-brand-kicker">SIAYA COUNTY · DEPARTMENT OF FISHERIES</p>
            <h1 className="auth-brand-title">Fish Monitoring App</h1>
          </div>
        </div>
        <h2 className="auth-sign-in-title">Sign in</h2>
        <p style={{ margin: '0 0 22px', color: '#64748b' }}>Use the username and password provided by your administrator.</p>

        {setupRequired ? (
          <div role="status" style={{ padding: '14px', borderRadius: '8px', background: '#fff7ed', color: '#9a3412', lineHeight: 1.5 }}>
            <strong>Administrator setup required</strong>
            <p style={{ margin: '8px 0 0' }}>
              {setupError || (
                <>
                  Set <code>ADMIN_USERNAME</code> and a unique <code>ADMIN_PASSWORD</code> (at least 12 characters) in the server environment, then restart or redeploy. On Render, use the service&apos;s Environment settings. Keep that password private.
                </>
              )}
            </p>
          </div>
        ) : (
          <>
            {setupError && <p role="alert" style={{ margin: '0 0 14px', padding: '11px', borderRadius: '8px', color: '#991b1b', background: '#fee2e2' }}>{setupError}</p>}
            <form onSubmit={submit}>
              <label style={{ display: 'block', marginBottom: '15px', fontWeight: '600', color: '#334155' }}>
                Username
                <input autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} style={inputStyle} />
              </label>
              <label style={{ display: 'block', marginBottom: '18px', fontWeight: '600', color: '#334155' }}>
                Password
                <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} style={inputStyle} />
              </label>
              {error && <p role="alert" style={{ margin: '0 0 14px', padding: '11px', borderRadius: '8px', color: '#991b1b', background: '#fee2e2' }}>{error}</p>}
              <button type="submit" disabled={isSubmitting} style={{ ...buttonStyle, width: '100%', opacity: isSubmitting ? 0.7 : 1 }}>
                {isSubmitting ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          </>
        )}
        <p style={{ margin: '20px 0 0', color: '#64748b', fontSize: '0.88rem' }}>Accounts are issued by a system administrator. Public registration is disabled.</p>
      </section>
    </main>
  );
}

export function AccountManagement({ users, onReload }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('collector');
  const [resetTarget, setResetTarget] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  const createAccount = async (event) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await requestJson('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role }),
      });
      setUsername('');
      setPassword('');
      setRole('collector');
      setMessage({ success: true, text: 'Account created. Give the user their username and temporary password privately.' });
      await onReload();
    } catch (error) {
      setMessage({ success: false, text: error.message });
    } finally {
      setBusy(false);
    }
  };

  const updateActive = async (user) => {
    setBusy(true);
    setMessage(null);
    try {
      await requestJson(`/api/users/${user.id}/active`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !user.active }),
      });
      await onReload();
    } catch (error) {
      setMessage({ success: false, text: error.message });
    } finally {
      setBusy(false);
    }
  };

  const resetUserPassword = async (event) => {
    event.preventDefault();
    if (!resetTarget) return;
    setBusy(true);
    setMessage(null);
    try {
      await requestJson(`/api/users/${resetTarget}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: resetPassword }),
      });
      setResetTarget('');
      setResetPassword('');
      setMessage({ success: true, text: 'Password reset. Deliver the new password privately.' });
    } catch (error) {
      setMessage({ success: false, text: error.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={{ display: 'grid', gap: '18px' }}>
      <div style={panelStyle}>
        <h2 style={{ marginTop: 0 }}>Create a user account</h2>
        <p style={{ color: '#64748b' }}>Collectors can submit and view only their own field records. Executives have read-only dashboard access.</p>
        <form onSubmit={createAccount} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: '14px', alignItems: 'end', marginTop: '18px' }}>
          <label style={{ fontWeight: '600' }}>
            Username
            <input required minLength="3" maxLength="40" pattern="[A-Za-z0-9._-]+" autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} style={inputStyle} />
          </label>
          <label style={{ fontWeight: '600' }}>
            Temporary password (12+ characters)
            <input required minLength="12" maxLength="256" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} style={inputStyle} />
          </label>
          <label style={{ fontWeight: '600' }}>
            Role
            <select value={role} onChange={(event) => setRole(event.target.value)} style={{ ...inputStyle, background: 'white' }}>
              <option value="collector">Data collector</option>
              <option value="executive">Executive (read-only)</option>
              <option value="admin">Administrator</option>
            </select>
          </label>
          <button type="submit" disabled={busy} style={buttonStyle}>{busy ? 'Saving…' : 'Create account'}</button>
        </form>
      </div>

      <div style={panelStyle}>
        <h2 style={{ marginTop: 0 }}>Accounts</h2>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
            <thead><tr style={{ textAlign: 'left', background: '#f1f5f9' }}>
              <th style={{ padding: '11px' }}>Username</th><th style={{ padding: '11px' }}>Role</th><th style={{ padding: '11px' }}>Status</th><th style={{ padding: '11px' }}>Actions</th>
            </tr></thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                  <td style={{ padding: '11px' }}>{user.username}</td>
                  <td style={{ padding: '11px', textTransform: 'capitalize' }}>{user.role}</td>
                  <td style={{ padding: '11px', color: user.active ? '#166534' : '#991b1b' }}>{user.active ? 'Active' : 'Disabled'}</td>
                  <td style={{ padding: '11px', display: 'flex', gap: '8px' }}>
                    <button type="button" disabled={busy} onClick={() => updateActive(user)} style={{ ...buttonStyle, background: user.active ? '#b91c1c' : '#15803d' }}>
                      {user.active ? 'Disable' : 'Enable'}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setResetTarget(user.id)} style={{ ...buttonStyle, background: '#475569' }}>Reset password</button>
                  </td>
                </tr>
              ))}
              {!users.length && <tr><td colSpan="4" style={{ padding: '18px', color: '#64748b' }}>No user accounts found.</td></tr>}
            </tbody>
          </table>
        </div>
        {resetTarget && (
          <form onSubmit={resetUserPassword} style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'end', marginTop: '18px' }}>
            <label style={{ flex: '1 1 260px', fontWeight: '600' }}>
              New password (12+ characters)
              <input required minLength="12" maxLength="256" type="password" autoComplete="new-password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} style={inputStyle} />
            </label>
            <button type="submit" disabled={busy} style={buttonStyle}>Save new password</button>
            <button type="button" onClick={() => setResetTarget('')} style={{ ...buttonStyle, background: '#64748b' }}>Cancel</button>
          </form>
        )}
      </div>

      {message && <p role="status" style={{ margin: 0, padding: '12px', borderRadius: '8px', color: message.success ? '#166534' : '#991b1b', background: message.success ? '#dcfce7' : '#fee2e2' }}>{message.text}</p>}
    </section>
  );
}

export function ChangePasswordForm() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    setMessage(null);
    try {
      const result = await requestJson('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setMessage({ success: true, text: result.message });
    } catch (error) {
      setMessage({ success: false, text: error.message });
    }
  };

  return (
    <form onSubmit={submit} style={{ maxWidth: '520px', display: 'grid', gap: '14px' }}>
      <label style={{ fontWeight: '600' }}>Current password<input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} style={inputStyle} /></label>
      <label style={{ fontWeight: '600' }}>New password (12+ characters)<input required minLength="12" maxLength="256" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} style={inputStyle} /></label>
      <button type="submit" style={buttonStyle}>Change password</button>
      {message && <p role="status" style={{ margin: 0, color: message.success ? '#166534' : '#991b1b' }}>{message.text}</p>}
    </form>
  );
}
