import type { Metadata } from 'next';
import { SITE } from '@/lib/content/site';

export interface BuildPublicMetadataInput {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
  image?: {
    url: string;
    width?: number;
    height?: number;
    alt?: string;
  };
}

const TITLE_BRAND_SUFFIX = ` — ${SITE.name}`;

/**
 * Format a page's base title so that the rendered `<title>` (including ` — Md. Redwan Ahmed`)
 * remains readable and concise without mid-word truncation.
 */
export function formatSeoBaseTitle(rawTitle: string, maxFullLength: number = 60): string {
  const cleaned = rawTitle.replace(/\s+/g, ' ').trim();
  if (!cleaned) return cleaned;

  const hasBrand = cleaned.includes(SITE.name);
  const maxBaseLength = hasBrand
    ? maxFullLength
    : Math.max(20, maxFullLength - TITLE_BRAND_SUFFIX.length);

  if (cleaned.length <= maxBaseLength) {
    return cleaned;
  }

  const slice = cleaned.slice(0, maxBaseLength);
  const lastSpace = slice.lastIndexOf(' ');
  const candidate = lastSpace >= Math.floor(maxBaseLength * 0.6) ? slice.slice(0, lastSpace) : slice;
  return candidate.replace(/[\s\-–—:|,/(&]+$/, '').trim();
}

/**
 * Trim a meta description cleanly on a word boundary so it stays within SERP snippet bounds.
 */
export function trimMetaDescription(rawDescription: string, maxLength: number = 158): string {
  const cleaned = rawDescription.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }

  const budget = Math.max(40, maxLength - 1);
  const slice = cleaned.slice(0, budget);
  const lastSpace = slice.lastIndexOf(' ');
  const candidate = lastSpace >= Math.floor(budget * 0.65) ? slice.slice(0, lastSpace) : slice;
  return `${candidate.replace(/[\s\-–—:|,;]+$/, '').trim()}…`;
}

/**
 * Concise, distinct base titles (<= 41 chars before ` — Md. Redwan Ahmed`)
 * so every case study renders an accurate, non-truncated SERP title (<= 60 chars total).
 */
export const PORTFOLIO_SEO_TITLES: Readonly<Record<string, string>> = {
  'vapt-fintech-api': 'Web & REST API Penetration Test Case',
  'enterprise-client-crm-portal': 'Client CRM & Encrypted Vault Platform',
  'fast-cyber-defense-platform': 'Fast Cyber Defense Agency & Portal',
  'jnuits-fullstack-platform': 'JnUITS Full-Stack Portal & Admin Platform',
  'sdgc-michigan-web-platform': 'Saugatuck Garden Club Web Platform',
  'openseo-selfhosted-cloud-stack': 'OpenSEO Self-Hosted Search Platform',
  'cybersecurity-sigma-falco-detection': 'Sigma Rules, Falco & Browser Hardening',
  'wazuh-siem-soc': 'Wazuh SIEM SOC & Linux Fleet Hardening',
  'osint-bec-fraud': 'OSINT & BEC Fraud Attribution Case',
  'q1-ml-healthcare-security': 'Q1 Scopus Elsevier ML Research Pipelines',
  'leadpilot-and-multi-cloud-bots': 'LeadPilot-OS & Multi-Cloud Bot Suite',
  'ledger-technical-publishing-stack': 'Ledger Blog Theme & Django/Java Stack',
  'wireguard-gateway-cloud-infra': 'WireGuard VPS Gateway & Cloud Infra',
  'emergency-breach-recovery': 'Compromised Server & Cloud Recovery',
  'opsec-fingerprint-proxy-engineering': 'Browser Fingerprint & SOCKS5 Routing',
};

export function resolvePortfolioSeoTitle(slug: string, title: string): string {
  return PORTFOLIO_SEO_TITLES[slug] ?? formatSeoBaseTitle(title, 60);
}

export function buildPublicMetadata({
  title,
  description,
  path,
  noindex = false,
  image,
}: BuildPublicMetadataInput): Metadata {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const fullUrl = normalizedPath === '/' ? SITE.url : `${SITE.url}${normalizedPath}`;
  const isPreviewDeployment = process.env.VERCEL_ENV === 'preview';
  const hasBrand = title.includes(SITE.name);
  const socialTitle = hasBrand ? title : `${title} — ${SITE.name}`;
  const ogImage = image ?? {
    url: '/opengraph-image',
    width: 1200,
    height: 630,
    alt: socialTitle,
  };

  return {
    title: hasBrand ? { absolute: title } : title,
    description,
    alternates: {
      canonical: normalizedPath,
    },
    openGraph: {
      type: 'website',
      locale: 'en_US',
      siteName: SITE.name,
      url: fullUrl,
      title: socialTitle,
      description,
      images: [ogImage],
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      images: [ogImage.url],
    },
    robots: isPreviewDeployment
      ? { index: false, follow: false }
      : noindex
        ? { index: false, follow: true }
        : { index: true, follow: true },
  };
}

export function resolveVerificationToken(raw?: string | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (/^\.+$/.test(trimmed)) return undefined;
  if (/^(?:replace|your[-_]|placeholder|example|todo|changeme)/i.test(trimmed)) {
    return undefined;
  }
  return /^[A-Za-z0-9._-]{8,}$/.test(trimmed) ? trimmed : undefined;
}

export function resolveSiteVerificationMetadata(): Metadata['verification'] | undefined {
  const google = resolveVerificationToken(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION);
  const bing = resolveVerificationToken(process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION);
  if (!google && !bing) return undefined;
  return {
    ...(google ? { google } : {}),
    ...(bing ? { other: { 'msvalidate.01': bing } } : {}),
  };
}

export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
