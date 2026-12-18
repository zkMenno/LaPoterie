import { maskSecret } from './settings.js';

export interface TemConfig {
  configured: boolean;
  secretKey: string;
  projectId: string;
  region: string;
  fromEmail: string;
  fromName: string;
}

export interface TemStatusView {
  configured: boolean;
  region: string;
  projectIdMasked: string;
  fromEmail: string;
  secretKeyMasked: string;
}

export interface TemSendParams {
  toEmail: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

export interface TemSendResult {
  ok: true;
  messageId: string;
}

export type TemEmailSender = (params: TemSendParams) => Promise<TemSendResult>;

function parseFromAddress(raw: string): { email: string; name: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { email: '', name: '' };
  const match = trimmed.match(/^(.*?)\s*<([^<>@\s]+@[^<>@\s]+)>$/);
  if (match) {
    return {
      name: match[1].replace(/^["']|["']$/g, '').trim(),
      email: match[2].trim().toLowerCase(),
    };
  }
  return { email: trimmed.toLowerCase(), name: 'La Poterie 3D' };
}

export function getTemConfig(): TemConfig {
  const secretKey = process.env.SCALEWAY_TEM_SECRET_KEY?.trim() || '';
  const projectId = process.env.SCALEWAY_TEM_PROJECT_ID?.trim() || '';
  const region = process.env.SCALEWAY_TEM_REGION?.trim() || 'fr-par';
  const parsedFrom = parseFromAddress(process.env.EMAIL_FROM || '');

  const configured = Boolean(secretKey && projectId && parsedFrom.email);
  return {
    configured,
    secretKey,
    projectId,
    region,
    fromEmail: parsedFrom.email,
    fromName: parsedFrom.name || 'La Poterie 3D',
  };
}

export function getTemStatusView(): TemStatusView {
  const cfg = getTemConfig();
  return {
    configured: cfg.configured,
    region: cfg.region,
    projectIdMasked: cfg.projectId ? maskSecret(cfg.projectId) : '',
    fromEmail: cfg.fromEmail,
    secretKeyMasked: cfg.secretKey ? maskSecret(cfg.secretKey) : '',
  };
}

export async function sendTemEmail(
  params: TemSendParams,
  opts?: { fetchImpl?: typeof fetch }
): Promise<TemSendResult> {
  const cfg = getTemConfig();
  if (!cfg.configured) {
    throw new Error('Scaleway Transactional Email is not configured on this server.');
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const endpoint = `https://api.scaleway.com/transactional-email/v1alpha1/regions/${encodeURIComponent(cfg.region)}/emails`;

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'X-Auth-Token': cfg.secretKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: {
        email: cfg.fromEmail,
        name: cfg.fromName,
      },
      to: [
        {
          email: params.toEmail,
          name: params.toName || '',
        },
      ],
      subject: params.subject,
      text: params.text,
      html: params.html,
      project_id: cfg.projectId,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    emails?: Array<{ id?: string }>;
    id?: string;
    message?: string;
  };

  if (!response.ok) {
    const detail = data?.message ? `: ${data.message}` : '';
    throw new Error(`Scaleway TEM request failed (HTTP ${response.status})${detail}`);
  }

  const messageId = data?.emails?.[0]?.id || data?.id || 'sent';
  return { ok: true, messageId };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildMagicLoginEmail(displayName: string, magicUrl: string): Pick<TemSendParams, 'subject' | 'text' | 'html'> {
  const safeName = escapeHtml(displayName);
  const safeUrl = escapeHtml(magicUrl);
  return {
    subject: 'Your La Poterie 3D sign-in link',
    text: [
      `Hi ${displayName},`,
      '',
      'Use this one-time link to sign in to La Poterie 3D (valid for 15 minutes):',
      magicUrl,
      '',
      'If you did not request this link, you can safely ignore this email.',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; color: #1c1917;">
        <h2 style="color: #047857; margin-bottom: 12px;">Sign in to La Poterie 3D</h2>
        <p>Hi ${safeName},</p>
        <p>Click the button below to sign in to La Poterie 3D. This link can be used once and expires in <strong>15 minutes</strong>.</p>
        <p style="margin: 24px 0;">
          <a href="${safeUrl}" style="background: #047857; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Sign in to La Poterie 3D</a>
        </p>
        <p style="font-size: 12px; color: #78716c;">Or copy this link into your browser:<br />${safeUrl}</p>
        <p style="font-size: 12px; color: #a8a29e;">If you did not request this email, you can safely ignore it.</p>
      </div>
    `.trim(),
  };
}

export function buildPasswordResetEmail(displayName: string, resetUrl: string): Pick<TemSendParams, 'subject' | 'text' | 'html'> {
  const safeName = escapeHtml(displayName);
  const safeUrl = escapeHtml(resetUrl);
  return {
    subject: 'Reset your La Poterie 3D password',
    text: [
      `Hi ${displayName},`,
      '',
      'Use this one-time link to set a new La Poterie 3D password (valid for 15 minutes):',
      resetUrl,
      '',
      'If you did not request a password reset, you can safely ignore this email.',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; color: #1c1917;">
        <h2 style="color: #047857; margin-bottom: 12px;">Reset your password</h2>
        <p>Hi ${safeName},</p>
        <p>Click the button below to choose a new password for La Poterie 3D. This link can be used once and expires in <strong>15 minutes</strong>.</p>
        <p style="margin: 24px 0;">
          <a href="${safeUrl}" style="background: #047857; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Reset Password</a>
        </p>
        <p style="font-size: 12px; color: #78716c;">Or copy this link into your browser:<br />${safeUrl}</p>
        <p style="font-size: 12px; color: #a8a29e;">If you did not request this email, you can safely ignore it.</p>
      </div>
    `.trim(),
  };
}

export function buildTestEmail(recipientName: string): Pick<TemSendParams, 'subject' | 'text' | 'html'> {
  const safeName = escapeHtml(recipientName);
  return {
    subject: 'La Poterie 3D — Scaleway TEM test email',
    text: `Hi ${recipientName},\n\nThis is a test email from La Poterie 3D confirming Scaleway Transactional Email is configured and working.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; color: #1c1917;">
        <h2 style="color: #047857; margin-bottom: 12px;">Scaleway TEM Test Successful</h2>
        <p>Hi ${safeName},</p>
        <p>This test email confirms that <strong>La Poterie 3D</strong> can send magic links and password reset emails via Scaleway Transactional Email.</p>
      </div>
    `.trim(),
  };
}
