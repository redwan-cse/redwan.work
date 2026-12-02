"use client"

import React, { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import Script from 'next/script';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import type { CountryCode } from 'libphonenumber-js';
import type { PolicyBundle } from '@/lib/contact/consent-policy';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
const Calendar = dynamic(
  () => import('@/components/ui/calendar').then((m) => m.Calendar),
  { ssr: false }
);
import { Checkbox } from "@/components/ui/checkbox";
import { Send, Loader2, CheckCircle, User, Mail, Globe, Phone, Briefcase, DollarSign, Clock, Info, CalendarIcon, Check, ChevronsUpDown, Copy, X } from "lucide-react";
import Link from "next/link";
import { countries, getCountryByCode, getTimezonesByCountry, allTimezones, Country } from "@/lib/countries-data";
import { cn } from "@/lib/utils";
import { formatBytes } from '@/lib/format';
import { parseBudgetRange } from '@/lib/contact/intake-contract';
import { useContactConsentPolicy } from '@/hooks/use-contact-consent-policy';
import { CONSENT_STALE_MESSAGE, CONSENT_UNAVAILABLE_MESSAGE } from '@/lib/contact/consent-client';
import type { ServiceCatalogItem } from '@/lib/content/site';

const SORTED_COUNTRIES: Country[] = [...countries].sort((a, b) => a.name.localeCompare(b.name));

function formatIsoDateLocal(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseLocalIsoDate(raw: string): Date | undefined {
  if (!raw) return undefined;
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  }
  const fallback = new Date(raw);
  return Number.isNaN(fallback.getTime()) ? undefined : fallback;
}
const RichTextEditor = dynamic(
  () => import('@/components/ui/rich-text-editor').then((m) => m.RichTextEditor),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[160px] w-full rounded-xl border border-input bg-background/60 p-3 text-sm text-muted-foreground">
        Loading editor...
      </div>
    ),
  }
);

/**
 * Contact intake: /api/contact validates consent, Turnstile and rate limits,
 * then persists to Supabase. The server supplies the ticket reference.
 * See docs/contact/README.md for required configuration.
 */

/**
 * Turnstile Configuration
 * 
 * The Turnstile site key is used to render the security widget.
 * The secret key is stored server-side in the API route.
 */
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

/**
 * Attachment limits — client-side mirror of the server-only lib/r2.ts constants
 * (CONTACT_MAX_FILES, CONTACT_MAX_SIZE_BYTES, CONTACT_ALLOWED_EXT) and the
 * shared lib/mime.ts CONTACT_ALLOWED cross-check map. lib/r2.ts is marked
 * 'server-only' so it cannot be imported here; keep these values in sync.
 */
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ACCEPTED_ATTACHMENT_EXTS = ['pdf', 'docx', 'doc', 'xlsx', 'png', 'jpg', 'jpeg', 'zip'];
const ATTACHMENT_ACCEPT_ATTR = '.pdf,.docx,.doc,.xlsx,.png,.jpg,.jpeg,.zip';
// Canonical mime per extension — the presign endpoint rejects mismatches
const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  zip: 'application/zip',
};

interface AttachedFile {
  key: string;
  filename: string;
  mime: string;
  size_bytes: number;
}

function attachmentExtension(filename: string): string {
  const parts = filename.toLowerCase().split('.');
  const ext = parts.length > 1 ? parts[parts.length - 1] : '';
  return ext === 'jpeg' ? 'jpg' : ext;
}

function attachmentMime(filename: string, browserType?: string): string {
  return EXT_TO_MIME[attachmentExtension(filename)] ?? browserType ?? 'application/octet-stream';
}

/**
 * WhatsApp Number Validation Helper
 * 
 * Validates a WhatsApp number using libphonenumber-js.
 * 
 * @param countryIso - ISO 3166-1 alpha-2 country code (e.g., "BD")
 * @param callingCode - Country calling code with + (e.g., "+880")
 * @param local - Local phone number digits only
 * @returns true if valid, error message string if invalid
 */
async function validateWhatsappNumber(
  countryIso: string,
  callingCode: string,
  local: string
): Promise<string | true> {
  // If empty, it's valid (field is optional)
  if (!local.trim()) {
    return true;
  }

  // Strip any non-digit characters from local input
  const cleanLocal = local.replace(/\D/g, '');

  // Build full E.164 number
  const fullNumber = `${callingCode}${cleanLocal}`;

  try {
    // Dynamically load libphonenumber-js only when validating a non-empty WhatsApp number
    const { isValidPhoneNumber } = await import('libphonenumber-js');
    if (!isValidPhoneNumber(fullNumber, countryIso as CountryCode)) {
      // Get country name for better error message
      const country = countries.find(c => c.code === countryIso);
      const countryName = country?.name || countryIso;
      return `Invalid phone number format for ${countryName}`;
    }
    return true;
  } catch {
    // If parsing fails, return generic error
    const country = countries.find(c => c.code === countryIso);
    const countryName = country?.name || countryIso;
    return `Invalid phone number format for ${countryName}`;
  }
}

// How did you find me options
const referralSources = [
  "Referral",
  "Upwork",
  "Fiverr",
  "LinkedIn",
  "Google",
  "GitHub",
  "YouTube",
  "Other"
];

const packageTierOptions = [
  { value: "Offer a Custom Deal (Custom Budget & Scope)", label: "Offer a Custom Deal (Propose Your Own Budget & Scope)" },
  { value: "Starter Package (Focused Scope)", label: "Starter Package (Focused Scope)" },
  { value: "Standard Package (Most Popular)", label: "Standard Package (Most Popular)" },
  { value: "Enterprise Package (Multi-Target / Full Production)", label: "Enterprise Package (Multi-Target / Full Production)" },
  { value: "Monthly Advisory & Support Retainer", label: "Monthly Advisory & Support Retainer" },
];

// Urgency options
const urgencyOptions = [
  { value: "immediately", label: "Immediately", priority: "High" },
  { value: "within_1_week", label: "Within 1 week", priority: "High" },
  { value: "within_1_month", label: "Within 1 month", priority: "Medium" },
  { value: "flexible", label: "Flexible", priority: "Low" }
];

/**
 * Convert 24-hour time (HH:MM) to 12-hour format (hh:mm AM/PM)
 * @param time24 - Time in 24-hour format, e.g., "13:30"
 * @returns Time in 12-hour format, e.g., "01:30 PM"
 */
function convertTo12Hour(time24: string): string {
  if (!time24) return '';
  
  const [hourStr, minuteStr] = time24.split(':');
  let hour = parseInt(hourStr, 10);
  const minute = minuteStr;
  
  const period = hour >= 12 ? 'PM' : 'AM';
  
  // Convert to 12-hour format
  if (hour === 0) {
    hour = 12;
  } else if (hour > 12) {
    hour = hour - 12;
  }
  
  // Format with leading zero for minutes, but not for hours
  return `${hour}:${minute} ${period}`;
}

/**
 * Convert 12-hour time (hh:mm AM/PM) to 24-hour format (HH:MM)
 * @param time12 - Time in 12-hour format, e.g., "01:30 PM"
 * @returns Time in 24-hour format, e.g., "13:30"
 */
function convertTo24Hour(time12: string): string {
  if (!time12) return '';
  
  const match = time12.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return '';
  
  let hour = parseInt(match[1], 10);
  const minute = match[2];
  const period = match[3].toUpperCase();
  
  // Convert to 24-hour format
  if (period === 'PM' && hour !== 12) {
    hour += 12;
  } else if (period === 'AM' && hour === 12) {
    hour = 0;
  }
  
  // Format with leading zeros
  const hourStr = hour.toString().padStart(2, '0');
  return `${hourStr}:${minute}`;
}

interface FormData {
  // Visible fields
  name: string;
  email: string;
  country: string;
  whatsAppCountryCode: string; // Country code for WhatsApp
  whatsAppNumber: string;      // Local WhatsApp number (combined with code on submit)
  preferredContactMethod: 'Email' | 'WhatsApp' | 'Both' | '';
  timeZone: string;
  preferredContactDate: string; // Optional ISO date
  bestTimeToContact: string;    // Time string in 12-hour format ("10:00 AM") or empty
  serviceType: string[];
  serviceTypeOther: string;     // Additional input when "Other" is selected
  packageTier: string;          // Optional preferred package tier or engagement model
  company: string;
  projectUrlOrFiles: string;
  projectSummary: string;
  ndaConfidentiality: boolean;  // Explicit intent; serialized as true/false
  urgency: string;
  budgetMin: string;
  budgetMax: string;
  howDidYouFindMe: string;
  howDidYouFindMeOther: string;    // Additional input when "Other" is selected
  howDidYouFindMeReferral: string; // Additional input when "Referral" is selected
  gdprConsent: boolean;         // Required checkbox, validated again by the server
}

interface FormErrors {
  [key: string]: string;
}

interface HiddenFields {
  sourcePage: string;
  deviceType: 'Mobile' | 'Desktop' | 'Tablet';
}

export default function EnhancedContactForm({
  initialServices = [],
  initialConsentPolicy = null,
}: {
  initialServices?: ServiceCatalogItem[];
  initialConsentPolicy?: PolicyBundle | null;
}) {
  const [formData, setFormData] = useState<FormData>({
    name: '',
    email: '',
    country: '',
    whatsAppCountryCode: '+880',
    whatsAppNumber: '',
    preferredContactMethod: '',
    timeZone: '',
    preferredContactDate: '',
    bestTimeToContact: '',
    serviceType: [],
    serviceTypeOther: '',
    packageTier: '',
    company: '',
    projectUrlOrFiles: '',
    projectSummary: '',
    ndaConfidentiality: false,
    urgency: '',
    budgetMin: '',
    budgetMax: '',
    howDidYouFindMe: '',
    howDidYouFindMeOther: '',
    howDidYouFindMeReferral: '',
    gdprConsent: false,
  });
  const [submittedTicketId, setSubmittedTicketId] = useState<string | null>(null);
  const [copiedTicket, setCopiedTicket] = useState(false);

  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = React.useRef(false);
  const { policy: consentPolicy, loading: policyLoading, error: policyError, refresh: refreshPolicy, replacePolicy } = useContactConsentPolicy(initialConsentPolicy);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [selectedCountryCode, setSelectedCountryCode] = useState('');
  const [selectedWhatsAppCountryCode, setSelectedWhatsAppCountryCode] = useState('');
  const [countryPopoverOpen, setCountryPopoverOpen] = useState(false);
  const [isPreferredDateOpen, setIsPreferredDateOpen] = useState(false);
  
  // Validation dialog state
  const [showValidationDialog, setShowValidationDialog] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  
  // Turnstile verification state
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);
  const [isTurnstileVerified, setIsTurnstileVerified] = useState(false);

  // Attachment upload state (metadata stored server-side on submit)
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Mirror of turnstileToken for non-reactive polling in getFreshTurnstileToken();
  // the generation counter increments on every widget solve, identifying the
  // freshest execution even if the issued token string were ever reused.
  const turnstileTokenRef = React.useRef<string | null>(null);
  const turnstileTokenConsumedRef = React.useRef(false);
  const turnstileGenerationRef = React.useRef(0);
  const turnstileContainerRef = React.useRef<HTMLDivElement>(null);
  const turnstileWidgetIdRef = React.useRef<string | null>(null);
  const [turnstileScriptReady, setTurnstileScriptReady] = useState(false);
  
  // Refs for form fields to enable scrolling and focusing
  const nameRef = React.useRef<HTMLInputElement>(null);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const countryRef = React.useRef<HTMLButtonElement>(null);
  const whatsAppNumberRef = React.useRef<HTMLInputElement>(null);
  const timeZoneRef = React.useRef<HTMLButtonElement>(null);
  const serviceTypeRef = React.useRef<HTMLButtonElement>(null);
  const projectSummaryRef = React.useRef<HTMLTextAreaElement>(null);
  const urgencyRef = React.useRef<HTMLButtonElement>(null);
  const budgetMinRef = React.useRef<HTMLInputElement>(null);
  const budgetMaxRef = React.useRef<HTMLInputElement>(null);
  const gdprConsentRef = React.useRef<HTMLButtonElement>(null);

  // Auto-detect timezone, country, and WhatsApp dial code on mount
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

      // Try to find a country that uses this timezone
      let detectedCountry: Country | undefined;
      for (const country of countries) {
        if (country.timezones.includes(detectedTimezone)) {
          detectedCountry = country;
          break;
        }
      }

      if (detectedCountry) {
        setSelectedCountryCode(detectedCountry.code);
        setSelectedWhatsAppCountryCode(detectedCountry.code);
        setFormData((prev) => ({
          ...prev,
          country: detectedCountry!.name,
          whatsAppCountryCode: detectedCountry!.phoneCode,
          timeZone: detectedTimezone,
        }));
      } else {
        // Fallback: just set timezone
        setFormData((prev) => ({
          ...prev,
          timeZone: detectedTimezone,
        }));
      }

      // Preselect service & package tier if passed via URL hash (#service=...&tier=...) or legacy query params (?service=...&tier=...)
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const rawHash = window.location.hash.replace(/^#/, '');
        const hp = rawHash.includes('=') ? new URLSearchParams(rawHash) : null;
        const slugParam = sp.get('service') ?? hp?.get('service') ?? null;
        const tierParam = sp.get('tier') ?? hp?.get('tier') ?? null;
        const matchedService = slugParam
          ? initialServices.find((s) => s.slug === slugParam)
          : undefined;

        let resolvedTierValue = '';
        if (matchedService && tierParam) {
          const matchedPkg = matchedService.packages.find(
            (p) => p.tier.toLowerCase() === tierParam.toLowerCase()
          );
          if (matchedPkg) {
            const tierTitle =
              matchedPkg.tier.charAt(0).toUpperCase() + matchedPkg.tier.slice(1);
            resolvedTierValue = `${tierTitle}: ${matchedPkg.name} ($${(matchedPkg.priceCents / 100).toLocaleString()})`;
          } else if (tierParam === 'custom') {
            resolvedTierValue = 'Custom Offer (Custom Budget & Scope)';
          }
        } else if (tierParam === 'custom') {
          resolvedTierValue = 'Custom Offer (Custom Budget & Scope)';
        }

        if (matchedService || resolvedTierValue) {
          setFormData((prev) => ({
            ...prev,
            serviceType: matchedService
              ? [matchedService.title]
              : prev.serviceType.length > 0
                ? prev.serviceType
                : ['Other'],
            packageTier: resolvedTierValue || prev.packageTier,
          }));
        }
      }
    }, 0);

    return () => window.clearTimeout(timer);
    // Run once on mount: prefill from browser locale and query params.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Explicit Cloudflare Turnstile widget lifecycle with clean turnstile.remove() on unmount
  // so SPA route changes away from /contact never leave orphaned widgets behind.
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;

    let cancelled = false;
    let retryTimer: number | undefined;

    const mountWidget = () => {
      if (cancelled || turnstileWidgetIdRef.current) return;
      const container = turnstileContainerRef.current;
      const turnstile = (window as any).turnstile;
      if (!container || !turnstile || typeof turnstile.render !== 'function') {
        retryTimer = window.setTimeout(mountWidget, 150);
        return;
      }

      try {
        const widgetId = turnstile.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'auto',
          size: 'flexible',
          action: 'contact-form',
          retry: 'auto',
          'retry-interval': 8000,
          'refresh-expired': 'auto',
          callback: (token: string) => {
            if (cancelled) return;
            turnstileGenerationRef.current += 1;
            turnstileTokenRef.current = token;
            turnstileTokenConsumedRef.current = false;
            setTurnstileToken(token);
            setIsTurnstileVerified(true);
            setTurnstileError(null);
          },
          'error-callback': () => {
            if (cancelled) return;
            turnstileTokenRef.current = null;
            turnstileTokenConsumedRef.current = true;
            setTurnstileToken(null);
            setIsTurnstileVerified(false);
            setTurnstileError('Security verification failed. Please refresh the page and try again.');
          },
          'expired-callback': () => {
            if (cancelled) return;
            turnstileTokenRef.current = null;
            turnstileTokenConsumedRef.current = true;
            setTurnstileToken(null);
            setIsTurnstileVerified(false);
            setTurnstileError('Security verification expired. The widget will automatically refresh.');
          },
        });
        turnstileWidgetIdRef.current = typeof widgetId === 'string' ? widgetId : null;
      } catch {
        // Ignore transient mount failures during fast route switches
      }
    };

    mountWidget();

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
      const widgetId = turnstileWidgetIdRef.current;
      turnstileWidgetIdRef.current = null;
      const turnstile = (window as any).turnstile;
      if (widgetId && turnstile && typeof turnstile.remove === 'function') {
        try {
          turnstile.remove(widgetId);
        } catch {
          // Widget may already have been detached by Cloudflare script
        }
      }
    };
  }, [turnstileScriptReady]);

  /**
   * Resets the managed Turnstile widget and resolves with a token from the NEW
   * execution it triggers (polled every 250 ms via the solve-generation
   * counter). The server replay guard consumes one token per protected call,
   * so every presign request and every submit needs its own fresh execution.
   */
  const getFreshTurnstileToken = (): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const turnstile = (window as any).turnstile;
      const widgetId = turnstileWidgetIdRef.current;
      if (!TURNSTILE_SITE_KEY || typeof turnstile === 'undefined') {
        reject(new Error('Security verification failed. Please refresh the page and try again.'));
        return;
      }
      const startGeneration = turnstileGenerationRef.current;
      turnstileTokenRef.current = null;
      setTurnstileToken(null);
      setIsTurnstileVerified(false);
      if (widgetId) {
        turnstile.reset(widgetId);
      } else {
        turnstile.reset();
      }
      const startedAt = Date.now();
      const pollForToken = () => {
        if (turnstileGenerationRef.current > startGeneration) {
          const token = turnstileTokenRef.current;
          if (token) {
            resolve(token);
            return;
          }
        }
        if (Date.now() - startedAt >= 15000) {
          reject(new Error('Security verification timed out. Please try again.'));
          return;
        }
        setTimeout(pollForToken, 250);
      };
      pollForToken();
    });

  const acquireTurnstileToken = async (): Promise<string> => {
    const existing = turnstileTokenRef.current;
    if (existing && !turnstileTokenConsumedRef.current) {
      turnstileTokenConsumedRef.current = true;
      return existing;
    }
    const fresh = await getFreshTurnstileToken();
    turnstileTokenConsumedRef.current = true;
    return fresh;
  };

  /**
   * Uploads selected files: client-side pre-validation, presign via
   * /api/uploads/presign, then direct PUT of each file to its signed URL.
   * A failure here never blocks submitting the form without attachments.
   */
  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files ? Array.from(e.target.files) : [];
    // Reset input so re-selecting the same file fires change again
    e.target.value = '';
    if (selected.length === 0) return;

    setUploadError(null);

    if (attachedFiles.length + selected.length > MAX_ATTACHMENTS) {
      setUploadError(`You can attach up to ${MAX_ATTACHMENTS} files in total.`);
      return;
    }
    for (const file of selected) {
      if (!ACCEPTED_ATTACHMENT_EXTS.includes(attachmentExtension(file.name))) {
        setUploadError(
          `"${file.name}" has an unsupported file type. Accepted: ${ACCEPTED_ATTACHMENT_EXTS.map(ext => `.${ext}`).join(', ')}`
        );
        return;
      }
      if (file.size < 1 || file.size > MAX_ATTACHMENT_BYTES) {
        setUploadError(
          `"${file.name}" is too large. Each file can be up to ${formatBytes(MAX_ATTACHMENT_BYTES)}.`
        );
        return;
      }
    }

    setUploading(true);
    try {
      const token = TURNSTILE_SITE_KEY ? await acquireTurnstileToken() : '';

      const presignResponse = await fetch('/api/uploads/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: selected.map((file) => ({
            filename: file.name,
            mime: attachmentMime(file.name, file.type),
            size: file.size,
          })),
          turnstileToken: token,
        }),
      });
      const presignData = await presignResponse.json().catch(() => null);
      if (!presignResponse.ok) {
        throw new Error(
          presignData?.error || 'Could not prepare your files for upload. Please try again.'
        );
      }

      const uploads: Array<{ key?: unknown; uploadUrl?: unknown; filename?: unknown }> =
        Array.isArray(presignData?.uploads) ? presignData.uploads : [];
      const uploaded: AttachedFile[] = [];

      // The presign route maps the files array positionally, so uploads[i]
      // corresponds to selected[i]. Never match by filename: duplicate names
      // within one batch would silently cross-wire bytes and metadata.
      if (uploads.length !== selected.length) {
        throw new Error('Could not prepare your files for upload. Please try again.');
      }
      for (let i = 0; i < uploads.length; i += 1) {
        const upload = uploads[i];
        if (
          typeof upload.key !== 'string' ||
          typeof upload.uploadUrl !== 'string' ||
          typeof upload.filename !== 'string'
        ) {
          throw new Error('Could not prepare your files for upload. Please try again.');
        }
        const file = selected[i];
        if (!file || file.name !== upload.filename) {
          throw new Error('Could not prepare your files for upload. Please try again.');
        }
        const mime = attachmentMime(file.name, file.type);
        const putResponse = await fetch(upload.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': mime },
        });
        if (!putResponse.ok) {
          throw new Error(`"${upload.filename}" could not be uploaded. Please try again.`);
        }
        uploaded.push({ key: upload.key, filename: upload.filename, mime, size_bytes: file.size });
      }

      setAttachedFiles((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Your files could not be uploaded. You can still submit the form without them.'
      );
    } finally {
      setUploading(false);
    }
  };

  // Removes only the local metadata — orphaned storage objects age out via cron
  const removeAttachedFile = (key: string) => {
    setAttachedFiles((prev) => prev.filter((file) => file.key !== key));
  };

  const handleInputChange = (field: keyof FormData, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    // Clear error when user starts typing
    if (errors[field]) {
      setErrors(prev => {
        const newErrors = { ...prev };
        delete newErrors[field];
        return newErrors;
      });
    }
  };

  const selectedProjectOption = formData.serviceType[0] || '';
  const selectedCatalogService = initialServices.find(
    (s) => s.title === selectedProjectOption
  );

  const availablePackageTierOptions = React.useMemo(() => {
    if (selectedProjectOption === 'Query Only / General Consultation') {
      return [
        {
          value: 'Query Only — No Package Required',
          label: 'Query Only — No Package Required',
        },
        {
          value: 'Custom Offer (Custom Budget & Scope)',
          label: 'Custom Offer (Custom Budget & Scope)',
        },
      ];
    }

    if (selectedCatalogService && selectedCatalogService.packages.length > 0) {
      const tiers = selectedCatalogService.packages.map((pkg) => {
        const tierLabel = pkg.tier.charAt(0).toUpperCase() + pkg.tier.slice(1);
        const value = `${tierLabel}: ${pkg.name} ($${(pkg.priceCents / 100).toLocaleString()})`;
        return {
          value,
          label: `${tierLabel} — ${pkg.name} ($${(pkg.priceCents / 100).toLocaleString()} · ~${pkg.deliveryDays}d)`,
        };
      });
      tiers.push({
        value: 'Custom Offer (Custom Budget & Scope)',
        label: 'Custom Offer (Propose Your Own Budget & Scope)',
      });
      return tiers;
    }

    return [
      {
        value: 'Starter Package (Focused Scope)',
        label: 'Starter Package (Focused Scope)',
      },
      {
        value: 'Standard Package (Most Popular)',
        label: 'Standard Package (Most Popular)',
      },
      {
        value: 'Enterprise Package (Multi-Target / Full Production)',
        label: 'Enterprise Package (Multi-Target / Full Production)',
      },
      {
        value: 'Custom Offer (Custom Budget & Scope)',
        label: 'Custom Offer (Propose Your Own Budget & Scope)',
      },
    ];
  }, [selectedProjectOption, selectedCatalogService]);

  const handleProjectSelect = (value: string) => {
    setFormData((prev) => {
      const matched = initialServices.find((s) => s.title === value);
      let nextTier = prev.packageTier;
      if (value === 'Query Only / General Consultation') {
        nextTier = 'Query Only — No Package Required';
      } else if (matched && matched.packages.length > 0) {
        const validValues = matched.packages.map((pkg) => {
          const tierLabel = pkg.tier.charAt(0).toUpperCase() + pkg.tier.slice(1);
          return `${tierLabel}: ${pkg.name} ($${(pkg.priceCents / 100).toLocaleString()})`;
        });
        validValues.push('Custom Offer (Custom Budget & Scope)');
        if (!validValues.includes(nextTier)) {
          const popularPkg =
            matched.packages.find((p) => p.popular) ?? matched.packages[0];
          const tierLabel =
            popularPkg.tier.charAt(0).toUpperCase() + popularPkg.tier.slice(1);
          nextTier = `${tierLabel}: ${popularPkg.name} ($${(popularPkg.priceCents / 100).toLocaleString()})`;
        }
      } else if (value === 'Other') {
        nextTier = 'Custom Offer (Custom Budget & Scope)';
      }

      return {
        ...prev,
        serviceType: value ? [value] : [],
        serviceTypeOther: value === 'Other' ? prev.serviceTypeOther : '',
        packageTier: nextTier,
      };
    });

    if (errors.serviceType) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors.serviceType;
        return newErrors;
      });
    }
  };

  const handleCountryChange = (countryCode: string) => {
    const country = getCountryByCode(countryCode);
    setSelectedCountryCode(countryCode);
    setSelectedWhatsAppCountryCode(country?.code || '');
    setCountryPopoverOpen(false); // Close the popover after selection
    
    // Get timezones for this country
    const countryTimezones = getTimezonesByCountry(country?.name || '');
    
    // Always set the first timezone if available, overriding any previous selection
    const autoSelectedTimezone = countryTimezones.length > 0 ? countryTimezones[0] : '';

    // Update all related fields in one state update
    setFormData(prev => ({
      ...prev,
      country: country?.name || countryCode,
      whatsAppCountryCode: country?.phoneCode || '', // Auto-set WhatsApp dial code
      timeZone: autoSelectedTimezone // This will update both formData AND the Select component's value
    }));

    // Clear timezone error if we successfully set a timezone
    if (autoSelectedTimezone && errors.timeZone) {
      setErrors(prev => {
        const newErrors = { ...prev };
        delete newErrors.timeZone;
        return newErrors;
      });
    }
  };

  /**
   * Validates the form and returns validation results
   * @returns Object with isValid flag and array of missing field labels
   */
  const validateForm = async (): Promise<{ isValid: boolean; errors: string[] }> => {
    const newErrors: FormErrors = {};
    const missingFields: string[] = [];

    // Required fields validation with user-friendly labels
    if (!formData.name.trim()) {
      newErrors.name = 'Name is required';
      missingFields.push('Full Name');
    }

    if (!formData.email.trim()) {
      newErrors.email = 'Email is required';
      missingFields.push('Email Address');
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(formData.email.trim())) {
      newErrors.email = 'Invalid email address';
      missingFields.push('Valid Email Address');
    }

    if (!formData.country) {
      newErrors.country = 'Country is required';
      missingFields.push('Country');
    }

    if (!formData.timeZone) {
      newErrors.timeZone = 'Time zone is required';
      missingFields.push('Time Zone');
    }

    if (formData.serviceType.length === 0) {
      newErrors.serviceType = 'Please select at least one service you need (or choose Other)';
      missingFields.push('Service(s) Needed');
    } else if (
      formData.serviceType.includes('Other') &&
      !formData.serviceTypeOther.trim()
    ) {
      newErrors.serviceType = 'Please specify the custom service you need under "Other"';
      missingFields.push('Custom Service Description (for "Other")');
    }

    if (!formData.projectSummary.trim()) {
      newErrors.projectSummary = 'Project summary is required';
      missingFields.push('Project Summary / Message');
    } else if (formData.projectSummary.trim().length < 30) {
      newErrors.projectSummary = 'Please provide at least 30 characters describing your project';
      missingFields.push('Project Summary / Message (minimum 30 characters)');
    } else if (formData.projectSummary.trim().length > 5000) {
      newErrors.projectSummary = 'Project summary must be 5,000 characters or fewer';
      missingFields.push('Project Summary / Message (maximum 5,000 characters)');
    }

    if (!formData.urgency) {
      newErrors.urgency = 'Please select urgency level';
      missingFields.push('Urgency');
    }

    // WhatsApp validation
    // 1. If WhatsApp is selected as preferred contact method, it's required
    if ((formData.preferredContactMethod === 'WhatsApp' || formData.preferredContactMethod === 'Both') && !formData.whatsAppNumber.trim()) {
      newErrors.whatsAppNumber = 'WhatsApp number is required when WhatsApp is selected as a contact method';
      missingFields.push('WhatsApp Number (required for selected contact method)');
    }
    // 2. If provided, validate using libphonenumber-js
    else if (formData.whatsAppNumber.trim()) {
      const validationResult = await validateWhatsappNumber(
        selectedWhatsAppCountryCode || 'BD',
        formData.whatsAppCountryCode || '+880',
        formData.whatsAppNumber
      );
      if (validationResult !== true) {
        newErrors.whatsAppNumber = validationResult;
        missingFields.push('Valid WhatsApp Number');
      }
    }

    // GDPR consent is required
    if (!consentPolicy) {
      newErrors.gdprConsent = CONSENT_UNAVAILABLE_MESSAGE;
      missingFields.push('Current Data & Privacy policy');
    } else if (!formData.gdprConsent) {
      newErrors.gdprConsent = 'You must agree to the data and privacy policy to submit';
      missingFields.push('Data & Privacy consent');
    }

    // Same whole-dollar contract as the server; never coerce user input.
    const budget = parseBudgetRange(formData.budgetMin, formData.budgetMax);
    if (!budget.ok) {
      newErrors.budgetMin = budget.error;
      newErrors.budgetMax = budget.error;
      missingFields.push(budget.error);
    }

    setErrors(newErrors);
    return {
      isValid: Object.keys(newErrors).length === 0,
      errors: missingFields
    };
  };

  const getDeviceType = (userAgent: string): 'Mobile' | 'Desktop' | 'Tablet' => {
    if (/mobile/i.test(userAgent)) return 'Mobile';
    if (/tablet|ipad/i.test(userAgent)) return 'Tablet';
    return 'Desktop';
  };

  /**
   * Scrolls to and focuses the first invalid field
   */
  const scrollToFirstError = () => {
    const errorFieldMap: Record<string, React.RefObject<HTMLElement | null>> = {
      name: nameRef as React.RefObject<HTMLElement | null>,
      email: emailRef as React.RefObject<HTMLElement | null>,
      country: countryRef as React.RefObject<HTMLElement | null>,
      whatsAppNumber: whatsAppNumberRef as React.RefObject<HTMLElement | null>,
      timeZone: timeZoneRef as React.RefObject<HTMLElement | null>,
      serviceType: serviceTypeRef as React.RefObject<HTMLElement | null>,
      projectSummary: projectSummaryRef as React.RefObject<HTMLElement | null>,
      urgency: urgencyRef as React.RefObject<HTMLElement | null>,
      budgetMin: budgetMinRef as React.RefObject<HTMLElement | null>,
      budgetMax: budgetMaxRef as React.RefObject<HTMLElement | null>,
      gdprConsent: gdprConsentRef as React.RefObject<HTMLElement | null>,
    };

    // Find the first error field
    for (const [field, ref] of Object.entries(errorFieldMap)) {
      if (errors[field] && ref.current) {
        // Scroll to the element with smooth behavior
        ref.current.scrollIntoView({ 
          behavior: 'smooth', 
          block: 'center'
        });
        
        // Focus the element after a short delay to ensure scroll completes
        setTimeout(() => {
          ref.current?.focus();
        }, 300);
        
        break;
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || uploading || policyLoading) return;

    const validation = await validateForm();
    
    if (!validation.isValid) {
      // Show validation dialog with missing fields
      setValidationErrors(validation.errors);
      setShowValidationDialog(true);
      return;
    }

    if (!consentPolicy) return;
    const displayedConsentVersion = consentPolicy.version;
    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      // Use an unconsumed Turnstile token if already solved on mount; only force a reset
      // when a prior presign or submit already consumed the token.
      const submitToken = TURNSTILE_SITE_KEY ? await acquireTurnstileToken() : null;

      setSubmittedTicketId(null);

      // Collect hidden/derived fields
      const hiddenFields: HiddenFields = {
        sourcePage: typeof window !== 'undefined' ? window.location.pathname : '/contact',
        deviceType: typeof navigator !== 'undefined' ? getDeviceType(navigator.userAgent) : 'Desktop',
      };

      // Normalize fields consumed by the Supabase lead parser.
      const submissionData = {
        // Visible fields
        name: formData.name.trim(),
        email: formData.email.trim(),
        country: formData.country,
        whatsAppNumber: formData.whatsAppCountryCode && formData.whatsAppNumber 
          ? `${formData.whatsAppCountryCode}${formData.whatsAppNumber.trim()}`
          : formData.whatsAppNumber.trim(),
        preferredContactMethod: formData.preferredContactMethod || '',
        timeZone: formData.timeZone,
        preferredContactDate: formData.preferredContactDate || '',
        bestTimeToContact: formData.bestTimeToContact || '',
        serviceType: (() => {
          const baseServices = formData.serviceType.includes('Other') && formData.serviceTypeOther
            ? formData.serviceType.filter(s => s !== 'Other').concat([`Other: ${formData.serviceTypeOther.trim()}`])
            : formData.serviceType;
          const joined = baseServices.join(', ');
          return formData.packageTier ? `${joined} [${formData.packageTier}]` : joined;
        })(),
        company: formData.company.trim(),
        projectUrlOrFiles: formData.projectUrlOrFiles.trim(),
        projectSummary: formData.projectSummary.trim(),
        ndaConfidentiality: formData.ndaConfidentiality ? 'true' : 'false',
        urgency: formData.urgency,
        howDidYouFindMe: formData.howDidYouFindMe === 'Referral' && formData.howDidYouFindMeReferral
          ? `Referred by ${formData.howDidYouFindMeReferral.trim()}`
          : formData.howDidYouFindMe === 'Other' && formData.howDidYouFindMeOther
          ? `Other: ${formData.howDidYouFindMeOther.trim()}`
          : formData.howDidYouFindMe,
        
        
        // Request context consumed by the lead parser
        sourcePage: hiddenFields.sourcePage,
        deviceType: hiddenFields.deviceType,
        
      };

      // Send only the live API contract, including explicit consent.
      const formFields = new FormData();
      
      formFields.append('gdprConsent', formData.gdprConsent ? 'true' : 'false');
      formFields.append('consentPolicyVersion', displayedConsentVersion);
      formFields.append('name', submissionData.name);
      formFields.append('email', submissionData.email);
      formFields.append('country', submissionData.country);
      formFields.append('whatsAppNumber', submissionData.whatsAppNumber);
      formFields.append('preferredContactMethod', submissionData.preferredContactMethod);
      formFields.append('timeZone', submissionData.timeZone);
      formFields.append('preferredContactDate', submissionData.preferredContactDate);
      formFields.append('bestTimeToContact', submissionData.bestTimeToContact);
      formFields.append('serviceType', submissionData.serviceType);
      formFields.append('company', submissionData.company);
      formFields.append('projectUrlOrFiles', submissionData.projectUrlOrFiles);
      formFields.append('projectSummary', submissionData.projectSummary);
      formFields.append('ndaConfidentiality', submissionData.ndaConfidentiality);
      formFields.append('urgency', submissionData.urgency);
      formFields.append('budgetMin', formData.budgetMin || '');
      formFields.append('budgetMax', formData.budgetMax || '');
      formFields.append('howDidYouFindMe', submissionData.howDidYouFindMe);
      formFields.append('sourcePage', submissionData.sourcePage);
      formFields.append('deviceType', submissionData.deviceType);

      // Attachment metadata for the Supabase sink (uploaded objects live in R2)
      if (attachedFiles.length > 0) {
        formFields.append('attachments', JSON.stringify(attachedFiles));
      }

      // Send the fresh token for server verification and single-use replay protection.
      if (submitToken) {
        formFields.append('cf-turnstile-response', submitToken);
      }

      // Submit to the sole Supabase-backed intake endpoint.
      const response = await fetch('/api/contact', {
        method: 'POST',
        body: formFields,
      });

      const result = await response.json().catch(() => null);

      if (response.status === 409 && result?.code === 'consent_stale') {
        // Keep all draft fields and uploaded metadata; never retry or recheck.
        setFormData(previous => ({ ...previous, gdprConsent: false }));
        replacePolicy(result.policy);
        setErrors({ gdprConsent: CONSENT_STALE_MESSAGE });
        requestAnimationFrame(() => gdprConsentRef.current?.focus());
        return;
      }
      if (result?.code === 'consent_unavailable') {
        setFormData(previous => ({ ...previous, gdprConsent: false }));
        replacePolicy(null);
        setErrors({ gdprConsent: CONSENT_UNAVAILABLE_MESSAGE });
        return;
      }
      if (!response.ok) {
        throw new Error(
          typeof result?.error === 'string' && result.error.trim()
            ? result.error
            : 'Failed to submit form. Please try again or contact us directly.'
        );
      }
      if (typeof result?.ticketRef !== 'string' || !result.ticketRef.trim()) {
        throw new Error('Contact reference unavailable.');
      }
      setSubmittedTicketId(result.ticketRef);

      // Show success message
      setSubmitSuccess(true);
      setFormData({
        name: '',
        email: '',
        country: '',
        whatsAppCountryCode: '+880',
        whatsAppNumber: '',
        preferredContactMethod: '',
        timeZone: '',
        preferredContactDate: '',
        bestTimeToContact: '',
        serviceType: [],
        serviceTypeOther: '',
        packageTier: '',
        company: '',
        projectUrlOrFiles: '',
        projectSummary: '',
        ndaConfidentiality: false,
        urgency: '',
        budgetMin: '',
        budgetMax: '',
        howDidYouFindMe: '',
        howDidYouFindMeOther: '',
        howDidYouFindMeReferral: '',
            gdprConsent: false,
      });
      setSelectedCountryCode('');
      setSelectedWhatsAppCountryCode('');

      // Clear uploaded attachments (they were persisted with this lead)
      setAttachedFiles([]);
      setUploadError(null);

      // Reset Turnstile widget and state
      turnstileTokenRef.current = null;
      turnstileTokenConsumedRef.current = true;
      setTurnstileToken(null);
      setIsTurnstileVerified(false);
      setTurnstileError(null);
      // Trigger Turnstile widget reset if available
      if (typeof (window as any).turnstile !== 'undefined') {
        if (turnstileWidgetIdRef.current) {
          (window as any).turnstile.reset(turnstileWidgetIdRef.current);
        } else {
          (window as any).turnstile.reset();
        }
      }

      setCopiedTicket(false);

    } catch (error) {
      console.error('❌ Form submission error:', error);
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : 'Failed to submit form. Please try again or contact us directly.';
      setErrors({ submit: message });
      setSubmittedTicketId(null);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const availableTimezones = formData.country 
    ? getTimezonesByCountry(formData.country) 
    : allTimezones;

  const whatsAppSelectValue = selectedWhatsAppCountryCode 
    || countries.find((c: Country) => c.phoneCode === formData.whatsAppCountryCode)?.code 
    || '';

  return (
    <div className="w-full">
      {/* Load Cloudflare Turnstile script in explicit render mode for clean SPA unmount cleanup */}
      {/* https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/ */}
      {TURNSTILE_SITE_KEY ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          async
          defer
          strategy="afterInteractive"
          onLoad={() => setTurnstileScriptReady(true)}
        />
      ) : null}
      
      <form onSubmit={handleSubmit} className="space-y-8" noValidate>
        {/* Contact Details Section */}
        <div className="space-y-6">
          <div className="flex items-center gap-2 pb-2 border-b border-primary/20">
            <User className="h-5 w-5 text-primary" />
            <h3 className="text-lg font-semibold">Contact Details</h3>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="name" className="flex items-center gap-1">
                Full Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="name"
                ref={nameRef}
                value={formData.name}
                onChange={(e) => handleInputChange('name', e.target.value)}
                placeholder="John Doe"
                aria-invalid={!!errors.name}
                aria-describedby={errors.name ? "name-error" : undefined}
                className={errors.name ? "border-destructive focus-visible:ring-destructive" : ""}
              />
              {errors.name && (
                <p id="name-error" className="text-sm text-destructive" role="alert">
                  {errors.name}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="email" className="flex items-center gap-1">
                Email Address <span className="text-destructive">*</span>
              </Label>
              <Input
                id="email"
                ref={emailRef}
                type="email"
                value={formData.email}
                onChange={(e) => handleInputChange('email', e.target.value)}
                placeholder="john@example.com"
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? "email-error" : undefined}
                className={errors.email ? "border-destructive focus-visible:ring-destructive" : ""}
              />
              {errors.email && (
                <p id="email-error" className="text-sm text-destructive" role="alert">
                  {errors.email}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="country" className="flex items-center gap-1">
                Country <span className="text-destructive">*</span>
              </Label>
              {/* Searchable country selector with keyboard navigation */}
              <Popover open={countryPopoverOpen} onOpenChange={setCountryPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="country"
                    ref={countryRef}
                    variant="outline"
                    role="combobox"
                    aria-expanded={countryPopoverOpen}
                    aria-invalid={!!errors.country}
                    aria-describedby={errors.country ? "country-error" : undefined}
                    className={cn(
                      "h-10 w-full justify-between font-sans text-base font-normal",
                      errors.country ? "border-destructive focus:ring-destructive" : "",
                      !selectedCountryCode && "text-muted-foreground"
                    )}
                  >
                    {selectedCountryCode ? (
                      <span className="flex items-center gap-2">
                        <span>{getCountryByCode(selectedCountryCode)?.flag}</span>
                        <span>{getCountryByCode(selectedCountryCode)?.name}</span>
                      </span>
                    ) : (
                      "Select your country"
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search country..." />
                    <CommandList>
                      <CommandEmpty>No country found.</CommandEmpty>
                      <CommandGroup>
                        {SORTED_COUNTRIES.map((country: Country) => (
                          <CommandItem
                            key={country.code}
                            value={country.name}
                            onSelect={() => handleCountryChange(country.code)}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                selectedCountryCode === country.code ? "opacity-100" : "opacity-0"
                              )}
                            />
                            <span className="mr-2">{country.flag}</span>
                            <span>{country.name}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              {errors.country && (
                <p id="country-error" className="text-sm text-destructive" role="alert">
                  {errors.country}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="whatsApp" className="flex items-center gap-1">
                <Phone className="h-4 w-4" />
                WhatsApp Number <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <div className="flex gap-2">
                <Select 
                  value={whatsAppSelectValue}
                  onValueChange={(value) => {
                    // Find the country by code and get its phone code
                    const selectedCountry = countries.find((c: Country) => c.code === value);
                    if (selectedCountry) {
                      handleInputChange('whatsAppCountryCode', selectedCountry.phoneCode);
                      setSelectedWhatsAppCountryCode(selectedCountry.code);
                    }
                  }}
                >
                  <SelectTrigger aria-label="WhatsApp country calling code" className="w-[112px] shrink-0 sm:w-[140px]">
                    <SelectValue placeholder="Code" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[300px]">
                    {SORTED_COUNTRIES.map((country: Country) => (
                      <SelectItem key={country.code} value={country.code}>
                        <span className="flex items-center gap-2">
                          <span>{country.flag}</span>
                          <span>{country.phoneCode}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  id="whatsApp"
                  ref={whatsAppNumberRef}
                  type="tel"
                  inputMode="numeric"
                  value={formData.whatsAppNumber}
                  onChange={(e) => {
                    // Strip non-digits and enforce max length based on E.164
                    const digitsOnly = e.target.value.replace(/\D/g, '');
                    const callingCodeDigits = (formData.whatsAppCountryCode || '+880').replace(/\D/g, '');
                    const maxLocalLength = 15 - callingCodeDigits.length;
                    const truncated = digitsOnly.slice(0, maxLocalLength);
                    handleInputChange('whatsAppNumber', truncated);
                  }}
                  maxLength={15 - (formData.whatsAppCountryCode || '+880').replace(/\D/g, '').length}
                  placeholder="1234567890"
                  aria-invalid={!!errors.whatsAppNumber}
                  aria-describedby={errors.whatsAppNumber ? "whatsApp-error" : undefined}
                  className={`flex-1 ${errors.whatsAppNumber ? "border-destructive focus-visible:ring-destructive" : ""}`}
                />
              </div>
              {errors.whatsAppNumber && (
                <p id="whatsApp-error" className="text-sm text-destructive" role="alert">
                  {errors.whatsAppNumber}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Used for quick, cost-effective communication. Country code auto-selected from your country.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="timezone" className="flex items-center gap-1">
              Time Zone <span className="text-destructive">*</span>
            </Label>
            <Select 
              key={`timezone-${formData.country}`} 
              value={formData.timeZone} 
              onValueChange={(value) => handleInputChange('timeZone', value)}
            >
              <SelectTrigger
                id="timezone"
                ref={timeZoneRef}
                className={errors.timeZone ? "border-destructive focus:ring-destructive" : ""}
                aria-invalid={!!errors.timeZone}
                aria-describedby={errors.timeZone ? "timezone-error" : undefined}
              >
                <SelectValue placeholder="Select your time zone" />
              </SelectTrigger>
              <SelectContent className="max-h-[300px]">
                {availableTimezones.map((tz: string) => (
                  <SelectItem key={tz} value={tz}>
                    {tz.replace(/_/g, ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.timeZone && (
              <p id="timezone-error" className="text-sm text-destructive" role="alert">
                {errors.timeZone}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Auto-selected based on your country. Adjust if needed.
            </p>
          </div>

          {/* Optional Contact Preferences (Collapsible to keep intake fast & uncluttered) */}
          <details className="rounded-xl border border-border/70 bg-muted/20 p-4">
            <summary className="cursor-pointer select-none text-sm font-semibold text-foreground">
              Optional: Call Scheduling &amp; Contact Preferences
            </summary>
            <div className="mt-4 grid items-start gap-6 lg:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="preferredContactMethod" className="leading-snug">
                Preferred Contact Method <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Select 
                value={formData.preferredContactMethod} 
                onValueChange={(value) => handleInputChange('preferredContactMethod', value as 'Email' | 'WhatsApp' | 'Both' | '')}
              >
                <SelectTrigger id="preferredContactMethod" className="h-10">
                  <SelectValue placeholder="Select method" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Email">Email</SelectItem>
                  <SelectItem value="WhatsApp">WhatsApp</SelectItem>
                  <SelectItem value="Both">Both</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                How would you prefer to be contacted?
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="bestTimeToContact" className="leading-snug">
                Best Time to Contact <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              
              {/* Time Picker - Segmented Control */}
              <div className="flex items-center gap-1.5">
                {/* Hour Select */}
                <Select 
                  value={formData.bestTimeToContact ? formData.bestTimeToContact.split(':')[0] : ''}
                  onValueChange={(hour) => {
                    const currentTime = formData.bestTimeToContact || '10:00 AM';
                    const parts = currentTime.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
                    const minute = parts ? parts[2] : '00';
                    const period = parts ? parts[3] : 'AM';
                    handleInputChange('bestTimeToContact', `${hour}:${minute} ${period}`);
                  }}
                >
                  <SelectTrigger
                    id="bestTimeToContact"
                    aria-label="Best time to contact hour"
                    className="h-10 min-w-0 flex-1 px-2.5"
                  >
                    <SelectValue placeholder="HH">
                      {formData.bestTimeToContact 
                        ? formData.bestTimeToContact.split(':')[0].padStart(2, '0')
                        : 'HH'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" className="min-w-[4.25rem] w-auto">
                    {Array.from({ length: 12 }, (_, i) => {
                      const hour = (i + 1).toString();
                      return (
                        <SelectItem key={hour} value={hour}>
                          {hour.padStart(2, '0')}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>

                {/* Separator */}
                <span className="text-muted-foreground font-medium">:</span>

                {/* Minute Select */}
                <Select 
                  value={formData.bestTimeToContact ? formData.bestTimeToContact.match(/:(\d{2})/)?.[1] : ''}
                  onValueChange={(minute) => {
                    const currentTime = formData.bestTimeToContact || '10:00 AM';
                    const parts = currentTime.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
                    const hour = parts ? parts[1] : '10';
                    const period = parts ? parts[3] : 'AM';
                    handleInputChange('bestTimeToContact', `${hour}:${minute} ${period}`);
                  }}
                >
                  <SelectTrigger
                    aria-label="Best time to contact minute"
                    className="h-10 min-w-0 flex-1 px-2.5"
                  >
                    <SelectValue placeholder="MM">
                      {formData.bestTimeToContact?.match(/:(\d{2})/)?.[1] || 'MM'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" className="min-w-[4.25rem] w-auto max-h-[200px]">
                    {Array.from({ length: 60 }, (_, i) => {
                      const minute = i.toString().padStart(2, '0');
                      return (
                        <SelectItem key={minute} value={minute}>
                          {minute}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>

                {/* AM/PM Select */}
                <Select 
                  value={formData.bestTimeToContact ? formData.bestTimeToContact.match(/\s*(AM|PM)/i)?.[1] : ''}
                  onValueChange={(period) => {
                    const currentTime = formData.bestTimeToContact || '10:00 AM';
                    const parts = currentTime.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
                    const hour = parts ? parts[1] : '10';
                    const minute = parts ? parts[2] : '00';
                    handleInputChange('bestTimeToContact', `${hour}:${minute} ${period}`);
                  }}
                >
                  <SelectTrigger
                    aria-label="Best time to contact AM or PM"
                    className="h-10 min-w-0 flex-1 px-2.5"
                  >
                    <SelectValue placeholder="AM">
                      {formData.bestTimeToContact?.match(/\s*(AM|PM)/i)?.[1] || 'AM'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="start" className="min-w-[4.5rem] w-auto">
                    <SelectItem value="AM">AM</SelectItem>
                    <SelectItem value="PM">PM</SelectItem>
                  </SelectContent>
                </Select>

                {/* Clear button */}
                {formData.bestTimeToContact && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleInputChange('bestTimeToContact', '')}
                    className="h-10 w-9 flex-shrink-0"
                  >
                    <span className="sr-only">Clear time</span>
                    <span className="text-muted-foreground hover:text-foreground">✕</span>
                  </Button>
                )}
              </div>
              
              {/* Conditional helper text and selected time display */}
              {(() => {
                // Check if we have a complete, valid time selected
                const hasTimeSelected = formData.bestTimeToContact && 
                  /^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(formData.bestTimeToContact);
                
                return hasTimeSelected ? (
                  // Show selected time when complete
                  <p className="text-xs text-muted-foreground font-normal">
                    Selected: {formData.bestTimeToContact}
                  </p>
                ) : (
                  // Show helper text when empty or incomplete
                  <p className="text-xs text-muted-foreground">
                    Pick a specific time or leave blank for flexible scheduling
                  </p>
                );
              })()}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="preferredContactDate" className="leading-snug">
                Preferred Contact Date <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Popover open={isPreferredDateOpen} onOpenChange={setIsPreferredDateOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="preferredContactDate"
                    variant="outline"
                    className={cn(
                      "h-10 w-full justify-start text-left font-normal",
                      !formData.preferredContactDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4" />
                    {formData.preferredContactDate ? (
                      formData.preferredContactDate
                    ) : (
                      <span>Pick a date</span>
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={parseLocalIsoDate(formData.preferredContactDate)}
                    onSelect={(date) => {
                      if (date) {
                        const formattedContactDate = formatIsoDateLocal(date);
                        handleInputChange("preferredContactDate", formattedContactDate);
                        setIsPreferredDateOpen(false);
                      } else {
                        handleInputChange("preferredContactDate", "");
                      }
                    }}
                    disabled={(date) => {
                      const today = new Date();
                      today.setHours(0, 0, 0, 0);
                      const threeMonthsFromNow = new Date();
                      threeMonthsFromNow.setDate(threeMonthsFromNow.getDate() + 90);
                      threeMonthsFromNow.setHours(23, 59, 59, 999);
                      return date < today || date > threeMonthsFromNow;
                    }}
                    initialFocus
                  />
                </PopoverContent>
              </Popover>
              <p className="text-xs text-muted-foreground">
                Select a date within the next 3 months
              </p>
            </div>
          </div>
          </details>
        </div>
        {/* Project Details Section */}
        <div className="space-y-6">
          <div className="flex items-center gap-2 pb-2 border-b border-primary/20">
            <Briefcase className="h-5 w-5 text-primary" />
            <h3 className="text-lg font-semibold">Project Details</h3>
          </div>

          <div className="grid items-start gap-6 md:grid-cols-2">
            {/* 1st Dropdown: Project / Service Option */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="serviceSelect" className="leading-snug">
                Project / Service Option <span className="text-destructive">*</span>
              </Label>
              <Select
                value={selectedProjectOption}
                onValueChange={(value) => handleProjectSelect(value)}
              >
                <SelectTrigger
                  id="serviceSelect"
                  ref={serviceTypeRef}
                  className={cn(
                    "h-10",
                    errors.serviceType && "border-destructive focus:ring-destructive"
                  )}
                  aria-invalid={!!errors.serviceType}
                >
                  <SelectValue placeholder="Select project or service option" />
                </SelectTrigger>
                <SelectContent>
                  {initialServices.map((service) => (
                    <SelectItem key={service.slug} value={service.title}>
                      {service.title} (From ${(service.startingPriceCents / 100).toLocaleString()})
                    </SelectItem>
                  ))}
                  <SelectItem value="Other">
                    Custom Project / Bespoke Service
                  </SelectItem>
                  <SelectItem value="Query Only / General Consultation">
                    Query Only / General Consultation
                  </SelectItem>
                </SelectContent>
              </Select>
              {errors.serviceType ? (
                <p className="text-xs text-destructive" role="alert">
                  {errors.serviceType}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Choose a catalog service, Custom Project, or Query Only.
                </p>
              )}
            </div>

            {/* 2nd Dropdown: Available Package Tier for Selected Project + Custom Option */}
            <div className="flex flex-col gap-2">
              <Label htmlFor="packageTier" className="leading-snug">
                Package / Engagement Tier <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Select
                value={formData.packageTier}
                onValueChange={(value) => handleInputChange('packageTier', value)}
              >
                <SelectTrigger id="packageTier" className="h-10">
                  <SelectValue placeholder="Select tier or custom option" />
                </SelectTrigger>
                <SelectContent>
                  {availablePackageTierOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {selectedCatalogService
                  ? `Showing all tiers for ${selectedCatalogService.title} + Custom Offer.`
                  : 'Select a package tier or propose a custom budget offer.'}
              </p>
            </div>
          </div>

          {/* Show additional text input when "Other" (Custom Project) is selected */}
          {formData.serviceType.includes('Other') && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="serviceTypeOther" className="leading-snug">
                Specify Custom Service Needed <span className="text-destructive">*</span>
              </Label>
              <Input
                id="serviceTypeOther"
                type="text"
                value={formData.serviceTypeOther}
                onChange={(e) => handleInputChange('serviceTypeOther', e.target.value)}
                placeholder="Describe the custom service, technical support, or consulting you need..."
                className="text-base"
              />
            </div>
          )}

          <div className="grid items-start gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="company" className="leading-snug">
                Company / Organization <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Input
                id="company"
                value={formData.company}
                onChange={(e) => handleInputChange('company', e.target.value)}
                placeholder="Acme Corporation"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="projectUrl" className="leading-snug">
                Target Domain, Repo or Project URL <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Input
                id="projectUrl"
                value={formData.projectUrlOrFiles}
                onChange={(e) => handleInputChange('projectUrlOrFiles', e.target.value)}
                placeholder="https://app.example.com or GitHub URL"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="projectSummary" className="flex items-center gap-1">
              Project Summary / Message <span className="text-destructive">*</span>
            </Label>
            <RichTextEditor
              id="projectSummary"
              textareaRef={projectSummaryRef}
              value={formData.projectSummary}
              onChange={(val) => handleInputChange('projectSummary', val)}
              placeholder="Please describe your project scope, security requirements, or questions in detail. Use the toolbar above for headings, bold, italic, bullet points, or tables..."
              minHeightClassName="min-h-[160px]"
              error={!!errors.projectSummary}
              ariaDescribedBy={errors.projectSummary ? "projectSummary-error" : undefined}
              disabled={isSubmitting}
            />
            {errors.projectSummary && (
              <p id="projectSummary-error" className="text-sm text-destructive" role="alert">
                {errors.projectSummary}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Minimum 30 characters. Supports rich formatting (Bold, Italic, Headings, Lists, Tables, Code).
            </p>
          </div>

          {/* Encrypted Attachment Vault */}
          <div className="space-y-2">
            <Label htmlFor="contactAttachments">
              Encrypted Attachment Vault (optional, up to 5 files, max 10 MB each)
            </Label>
            <Input
              id="contactAttachments"
              type="file"
              multiple
              accept={ATTACHMENT_ACCEPT_ATTR}
              onChange={handleFilesSelected}
              disabled={uploading || isSubmitting}
              aria-invalid={!!uploadError}
              aria-describedby={uploadError ? "attachments-error" : undefined}
              className={uploadError ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {uploading && (
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <Loader2 className="h-3 w-3 animate-spin" />
                Uploading files…
              </p>
            )}
            {uploadError && (
              <p id="attachments-error" className="text-sm text-destructive" role="alert">
                {uploadError}
              </p>
            )}
            {attachedFiles.length > 0 && (
              <ul className="space-y-2">
                {attachedFiles.map((file) => (
                  <li
                    key={file.key}
                    className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
                  >
                    <span className="truncate text-sm" title={file.filename}>
                      {file.filename}
                    </span>
                    <span className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatBytes(file.size_bytes)}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 flex-shrink-0"
                      onClick={() => removeAttachedFile(file.key)}
                      aria-label={`Remove ${file.filename}`}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {!uploading && !uploadError && (
              <p className="text-xs text-muted-foreground">
                {consentPolicy?.attachmentNotice ?? 'Accepted: PDF, Word, Excel, PNG, JPG, ZIP. Files are stored privately and deleted after 90 days.'}
              </p>
            )}
          </div>

          <div className="flex items-center space-x-3 p-4 border rounded-lg bg-muted/30">
            <Checkbox
              id="ndaConfidentiality"
              checked={!!formData.ndaConfidentiality}
              onCheckedChange={(checked) => 
                handleInputChange('ndaConfidentiality', checked === true)
              }
              className="mt-0.5"
            />
            <Label
              htmlFor="ndaConfidentiality"
              className="text-sm font-normal cursor-pointer leading-normal"
            >
              This project may require an NDA or strict confidentiality agreement.
            </Label>
          </div>

          <div className="grid items-start gap-6 md:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="urgency" className="flex flex-wrap items-center gap-1 leading-snug">
                <Clock className="h-4 w-4 shrink-0" />
                <span>Urgency</span> <span className="text-destructive">*</span>
              </Label>
              <Select value={formData.urgency} onValueChange={(value) => handleInputChange('urgency', value)}>
                <SelectTrigger
                  id="urgency"
                  ref={urgencyRef}
                  className={cn("h-10", errors.urgency && "border-destructive focus:ring-destructive")}
                  aria-invalid={!!errors.urgency}
                  aria-describedby={errors.urgency ? "urgency-error" : undefined}
                >
                  <SelectValue placeholder="Select urgency" />
                </SelectTrigger>
                <SelectContent>
                  {urgencyOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.urgency && (
                <p id="urgency-error" className="text-sm text-destructive" role="alert">
                  {errors.urgency}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="budgetMin" className="flex flex-wrap items-center gap-1 leading-snug">
                <DollarSign className="h-4 w-4 shrink-0" />
                <span>Budget Min (USD)</span> <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Input
                id="budgetMin"
                ref={budgetMinRef}
                type="text"
                inputMode="numeric"
                value={formData.budgetMin}
                onChange={(e) => handleInputChange('budgetMin', e.target.value)}
                placeholder="100"
                aria-invalid={!!errors.budgetMin}
                aria-describedby={errors.budgetMin ? "budgetMin-error" : undefined}
                className={errors.budgetMin ? "border-destructive focus-visible:ring-destructive" : ""}
              />
              {errors.budgetMin && (
                <p id="budgetMin-error" className="text-sm text-destructive" role="alert">
                  {errors.budgetMin}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="budgetMax" className="flex flex-wrap items-center gap-1 leading-snug">
                <DollarSign className="h-4 w-4 shrink-0" />
                <span>Budget Max (USD)</span> <span className="text-muted-foreground text-xs">(optional)</span>
              </Label>
              <Input
                id="budgetMax"
                ref={budgetMaxRef}
                type="text"
                inputMode="numeric"
                value={formData.budgetMax}
                onChange={(e) => handleInputChange('budgetMax', e.target.value)}
                placeholder="1500"
                aria-invalid={!!errors.budgetMax}
                aria-describedby={errors.budgetMax ? "budgetMax-error" : undefined}
                className={errors.budgetMax ? "border-destructive focus-visible:ring-destructive" : ""}
              />
              {errors.budgetMax && (
                <p id="budgetMax-error" className="text-sm text-destructive" role="alert">
                  {errors.budgetMax}
                </p>
              )}
            </div>
          </div>
        </div>

        <details className="rounded-xl border border-border/70 bg-muted/20 p-4">
          <summary className="cursor-pointer select-none text-sm font-semibold text-foreground">
            Optional: How Did You Find Me? (Referral &amp; Attribution)
          </summary>
          <div className="mt-4 space-y-2">
            <Label htmlFor="howDidYouFindMe">
              How did you find me? <span className="text-muted-foreground text-xs">(optional)</span>
            </Label>
            <Select value={formData.howDidYouFindMe} onValueChange={(value) => {
              handleInputChange('howDidYouFindMe', value);
              // Clear the "Other" field if user changes selection away from "Other"
              if (value !== 'Other') {
                handleInputChange('howDidYouFindMeOther', '');
              }
              // Clear the "Referral" field if user changes selection away from "Referral"
              if (value !== 'Referral') {
                handleInputChange('howDidYouFindMeReferral', '');
              }
            }}>
              <SelectTrigger id="howDidYouFindMe" className="h-10">
                <SelectValue placeholder="Select an option" />
              </SelectTrigger>
              <SelectContent>
                {referralSources.map((source) => (
                  <SelectItem key={source} value={source}>
                    {source}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            
            {/* Show additional text input when "Referral" is selected */}
            {formData.howDidYouFindMe === 'Referral' && (
              <div className="pt-2">
                <Input
                  id="howDidYouFindMeReferral"
                  aria-label="Who referred you"
                  type="text"
                  value={formData.howDidYouFindMeReferral}
                  onChange={(e) => handleInputChange('howDidYouFindMeReferral', e.target.value)}
                  placeholder="Who referred you? (optional but appreciated)"
                  className="text-base"
                />
              </div>
            )}
            
            {/* Show additional text input when "Other" is selected */}
            {formData.howDidYouFindMe === 'Other' && (
              <div className="pt-2">
                <Input
                  id="howDidYouFindMeOther"
                  aria-label="Specify how you found me"
                  type="text"
                  value={formData.howDidYouFindMeOther}
                  onChange={(e) => handleInputChange('howDidYouFindMeOther', e.target.value)}
                  placeholder="Please specify (e.g., Twitter, Conference, etc.)"
                  className="text-base"
                />
              </div>
            )}
          </div>
        </details>

        {policyLoading && <p role="status" className="text-sm text-muted-foreground">Loading privacy policy verification...</p>}
        {policyError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">{policyError}</p>
            <Button type="button" variant="outline" disabled={policyLoading || isSubmitting} onClick={() => {
              setFormData(previous => ({ ...previous, gdprConsent: false }));
              void refreshPolicy();
            }}>Retry privacy verification</Button>
          </div>
        )}
        {/* GDPR & Privacy Policy Consent */}
        <div className="flex items-start space-x-3 p-4 border rounded-lg bg-muted/30">
          <Checkbox
            id="gdprConsent"
            ref={gdprConsentRef}
            checked={formData.gdprConsent}
            onCheckedChange={(checked) => handleInputChange('gdprConsent', checked === true)}
            disabled={!consentPolicy || policyLoading || isSubmitting}
            aria-describedby={errors.gdprConsent ? 'gdprConsent-error' : undefined}
            aria-invalid={!!errors.gdprConsent}
            className={`mt-0.5 ${errors.gdprConsent ? "border-destructive" : ""}`}
          />
          <div className="space-y-1 flex-1">
            <div className="text-sm leading-normal">
              <Label
                htmlFor="gdprConsent"
                className="text-sm font-medium cursor-pointer leading-normal inline"
              >
                <span className="text-destructive">*</span>{" "}
                {consentPolicy?.checkbox ??
                  'I agree that my information and any attached files will be processed to review and respond to my request.'}
              </Label>{" "}
              <span className="text-xs text-muted-foreground">
                (
                <Link href="/privacy" className="text-primary underline underline-offset-4 hover:text-primary/80">
                  Privacy Policy
                </Link>
                {" · "}
                <Link href="/tos" className="text-primary underline underline-offset-4 hover:text-primary/80">
                  Terms of Service
                </Link>
                {consentPolicy?.version ? ` · Policy ${consentPolicy.version}` : ''})
              </span>
            </div>
            {consentPolicy?.privacyNotice && (
              <p className="text-xs text-muted-foreground mt-1">
                {consentPolicy.privacyNotice}
              </p>
            )}
            {errors.gdprConsent && (
              <p id="gdprConsent-error" className="text-xs text-destructive mt-2" role="alert">
                {errors.gdprConsent}
              </p>
            )}
          </div>
        </div>

        {/* Persistent Submission Confirmation Card */}
        {submitSuccess && submittedTicketId && (
          <Card role="status" className="border-emerald-500/60 bg-emerald-500/10">
            <CardContent className="flex items-start gap-3 p-4">
              <CheckCircle className="mt-0.5 h-6 w-6 flex-shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div className="flex-1">
                <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Thank you! Your request has been received.
                </p>
                <p className="text-sm text-muted-foreground">
                  Save your reference below — I&apos;ll review your inquiry and get back to you within 12–24 hours.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-foreground">
                    Your Ticket ID:{' '}
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                      {submittedTicketId}
                    </span>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => {
                      void navigator.clipboard.writeText(submittedTicketId).then(() => {
                        setCopiedTicket(true);
                        window.setTimeout(() => setCopiedTicket(false), 2000);
                      });
                    }}
                  >
                    {copiedTicket ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Ticket ID
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground"
                    onClick={() => {
                      setSubmitSuccess(false);
                      setSubmittedTicketId(null);
                      setCopiedTicket(false);
                    }}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {errors.submit && (
          <Card role="alert" className="border-destructive bg-destructive/10">
            <CardContent className="p-4">
              <p className="text-sm font-semibold text-destructive">{errors.submit}</p>
              <p className="text-xs text-muted-foreground mt-1">
                Please try again or contact us directly via WhatsApp or email.
              </p>
            </CardContent>
          </Card>
        )}

        {/* Bottom Row: Required fields text + Turnstile widget + Submit button */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4">
          {/* Left: Required fields text */}
          <p className="text-sm text-muted-foreground">
            <span className="text-destructive">*</span> Required fields
          </p>

          {/* Center: Cloudflare Turnstile Widget */}
          {TURNSTILE_SITE_KEY ? (
            <div className="flex items-center justify-center min-h-[65px] w-full sm:w-auto">
              <div
                ref={turnstileContainerRef}
                data-size="flexible"
                className="w-full max-w-full"
              />
            </div>
          ) : (
            <div className="flex items-center justify-center min-h-[65px]">
              <Card className="border-amber-500/50 bg-amber-500/10">
                <CardContent className="p-2">
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    <strong>⚠️ Dev:</strong> Turnstile not configured
                  </p>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Right: Submit button */}
          <Button
            type="submit"
            size="lg"
            disabled={isSubmitting || uploading || policyLoading || !consentPolicy || (TURNSTILE_SITE_KEY ? !isTurnstileVerified : false)}
            className="w-full sm:w-auto min-w-[200px] bg-gradient-to-r from-primary to-primary/80 hover:from-primary/90 hover:to-primary/70"
            title={
              TURNSTILE_SITE_KEY && !isTurnstileVerified 
                ? "Please complete the security verification" 
                : undefined
            }
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <Send className="mr-2 h-5 w-5" />
                Send Request
              </>
            )}
          </Button>
        </div>

        {/* Turnstile Error Message - Below the form row */}
        {turnstileError && (
          <Card role="alert" className="border-destructive/50 bg-destructive/10 -mt-2">
            <CardContent className="p-3">
              <p className="text-xs text-destructive text-center">
                {turnstileError}
              </p>
            </CardContent>
          </Card>
        )}
      </form>

      {/* Validation Dialog */}
      <Dialog open={showValidationDialog} onOpenChange={setShowValidationDialog}>
        <DialogContent hideCloseButton className="w-[90vw] max-h-[90dvh] max-w-sm overflow-y-auto md:max-w-md my-6 rounded-2xl shadow-xl p-0 gap-0 animate-in fade-in-0 zoom-in-95 duration-150">
          <DialogHeader className="px-6 pt-5 pb-3 space-y-3">
            <DialogTitle className="text-base md:text-lg font-semibold flex items-center justify-center gap-2 leading-tight">
              <Info className="h-5 w-5 text-amber-500 flex-shrink-0" />
              <span>Please complete the required fields</span>
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground leading-relaxed text-center">
              Before sending your request, please fill in the following:
            </DialogDescription>
          </DialogHeader>
          
          <div className="px-6 pb-6">
            <ul className="space-y-1.5 mb-6 pl-2">
              {validationErrors.map((error, index) => (
                <li key={index} className="flex items-start gap-2.5 text-sm group">
                  <span className="flex-shrink-0 w-1 h-1 rounded-full bg-destructive mt-2" />
                  <span className="text-foreground leading-relaxed">{error}</span>
                </li>
              ))}
            </ul>
            
            <div className="mt-6 flex justify-center">
              <Button
                onClick={() => {
                  setShowValidationDialog(false);
                  // Scroll to first error after dialog closes
                  setTimeout(() => {
                    scrollToFirstError();
                  }, 100);
                }}
                className="w-full md:w-auto min-w-[140px] h-11 text-base font-medium bg-gradient-to-r from-primary to-primary/80 hover:from-primary/90 hover:to-primary/70 shadow-md"
              >
                Got it
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
