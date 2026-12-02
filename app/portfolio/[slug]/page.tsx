import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  Workflow,
} from 'lucide-react';
import { getRelatedBlogPosts, stripHtmlToPlainText } from '@/lib/blogger';
import { getPublicPortfolioItems, getPublicServicesCatalog } from '@/lib/cms/queries';
import { PORTFOLIO_ITEMS, SERVICE_PILLARS, SITE } from '@/lib/content/site';
import {
  buildPublicMetadata,
  resolvePortfolioSeoTitle,
  serializeJsonLd,
  trimMetaDescription,
} from '@/lib/seo/metadata';
import { getServiceSeoPlaybook } from '@/lib/seo/service-playbooks';
import { buildBreadcrumbJsonLd, buildCaseStudyJsonLd } from '@/lib/seo/structured-data';
import { trySanitizeHttpUrl } from '@/lib/security/safe-redirect';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const revalidate = 300;

export async function generateStaticParams(): Promise<Array<{ slug: string }>> {
  try {
    const items = await getPublicPortfolioItems();
    if (items.length > 0) {
      return items.map((item) => ({ slug: item.slug }));
    }
  } catch {
    // Fall back to canonical case-study slugs during offline static builds.
  }
  return PORTFOLIO_ITEMS.map((item) => ({ slug: item.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const items = await getPublicPortfolioItems();
  const study = items.find((i) => i.slug === slug);
  if (!study) {
    notFound();
  }
  return buildPublicMetadata({
    title: resolvePortfolioSeoTitle(study.slug, study.title),
    description: trimMetaDescription(study.summary, 158),
    path: `/portfolio/${study.slug}`,
    image: {
      url: `/portfolio/${study.slug}/opengraph-image`,
      width: 1200,
      height: 630,
      alt: `${study.code}: ${study.title} — ${SITE.name}`,
    },
  });
}

export default async function PortfolioCaseStudyPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [items, services] = await Promise.all([
    getPublicPortfolioItems(),
    getPublicServicesCatalog(),
  ]);
  const studyIndex = items.findIndex((i) => i.slug === slug);
  const study = studyIndex >= 0 ? items[studyIndex] : undefined;
  if (!study) notFound();

  const relatedService = services.find((svc) => svc.slug === study.relatedServiceSlug);
  const servicePlaybook = relatedService ? getServiceSeoPlaybook(relatedService) : null;
  const relatedPosts = await getRelatedBlogPosts(
    [...study.stack, ...(servicePlaybook?.blogKeywords ?? [])],
    3
  );

  const rotatedSiblings = [
    ...items.slice(studyIndex + 1),
    ...items.slice(0, studyIndex),
  ];
  const relatedStudies = [
    ...rotatedSiblings.filter((item) => item.pillar === study.pillar),
    ...rotatedSiblings.filter((item) => item.pillar !== study.pillar),
  ].slice(0, 3);

  const pillarMeta = SERVICE_PILLARS[study.pillar];
  const structuredData = [
    buildBreadcrumbJsonLd([
      { name: 'Home', path: '/' },
      { name: 'Portfolio', path: '/portfolio' },
      { name: study.title, path: `/portfolio/${study.slug}` },
    ]),
    buildCaseStudyJsonLd(study),
  ];

  return (
    <div className="container py-12 md:py-16">
      {structuredData.map((schema, i) => (
        <script
          key={`portfolio-jsonld-${i}`}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }}
        />
      ))}

      <div className="mb-8 space-y-4">
        <Link
          href="/portfolio"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          All Case Studies
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs text-primary">
            {study.code}
          </Badge>
          <Badge variant="secondary" className="font-mono text-xs">
            {pillarMeta?.shortLabel ?? study.pillar}
          </Badge>
          <Badge variant="outline" className="font-mono text-xs">
            {study.clientSector} · {study.year}
          </Badge>
        </div>

        <h1 className="max-w-4xl text-3xl font-bold tracking-tight sm:text-4xl">
          {study.title}
        </h1>

        <div className="inline-block rounded-full border border-primary/30 bg-primary/8 px-3.5 py-1 font-mono text-xs font-semibold text-primary">
          {study.headlineMetric}
        </div>

        <p className="max-w-3xl text-base leading-relaxed text-muted-foreground">
          {study.summary}
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button asChild size="sm" className="gap-1.5 rounded-full">
            <Link href={`/services/${study.relatedServiceSlug}`}>
              View Related Service Package
              {relatedService ? <span className="sr-only">: {relatedService.title}</span> : null}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
          {(() => {
            const safeExternalUrl = trySanitizeHttpUrl(study.externalUrl);
            if (!safeExternalUrl) return null;
            return (
              <Button asChild size="sm" variant="outline" className="gap-1.5 rounded-full">
                <a href={safeExternalUrl} target="_blank" rel="noopener noreferrer">
                  Reference / Source
                  <span className="sr-only"> for {study.title}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </Button>
            );
          })()}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="text-lg">Challenge &amp; Engineering Approach</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Problem Statement
              </h3>
              <p className="leading-relaxed text-muted-foreground">{study.challenge}</p>
            </div>
            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Execution Steps
              </h3>
              <ol className="list-decimal space-y-1.5 pl-4 text-muted-foreground">
                {study.approach.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle className="text-lg">Verified Outcomes &amp; Architecture Stack</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5 text-sm">
            <ul className="space-y-2">
              {study.outcomes.map((outcome) => (
                <li key={outcome} className="flex items-start gap-2">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span>{outcome}</span>
                </li>
              ))}
            </ul>
            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Tools &amp; Technologies
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {study.stack.map((tech) => (
                  <Badge key={tech} variant="outline" className="font-mono text-xs">
                    {tech}
                  </Badge>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Linked Service Delivery Workflow & Security Governance */}
      {relatedService && servicePlaybook && (
        <section
          aria-labelledby="engagement-governance-heading"
          className="mt-12 space-y-6 border-t border-border/70 pt-10"
        >
          <div className="space-y-2">
            <Badge variant="outline" className="gap-1.5 font-mono text-xs text-primary">
              <Workflow className="h-3.5 w-3.5" aria-hidden="true" />
              DELIVERY METHODOLOGY &amp; GOVERNANCE
            </Badge>
            <h2 id="engagement-governance-heading" className="text-2xl font-bold tracking-tight">
              How Similar {relatedService.title} Engagements Are Delivered
            </h2>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {servicePlaybook.executiveOverview}
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {servicePlaybook.workflowSteps.map((step) => (
              <Card key={step.phase} className="border-border/80 bg-card/85">
                <CardHeader className="pb-2">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-primary">
                    {step.phase}
                  </span>
                  <CardTitle as="h3" className="text-base leading-snug">
                    {step.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs leading-relaxed text-muted-foreground">
                  {step.detail}
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="border-border/80 bg-card/80">
            <CardHeader className="pb-3">
              <CardTitle as="h3" className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
                Scope Authorization, Confidentiality &amp; Deliverable Standards
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2.5 text-xs leading-relaxed text-muted-foreground sm:grid-cols-2">
                {servicePlaybook.governanceStandards.map((standard) => (
                  <li key={standard} className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>{standard}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      )}

      {/* Related Technical Articles from blogs.redwan.work */}
      {relatedPosts.length > 0 && (
        <section
          aria-labelledby="portfolio-articles-heading"
          className="mt-12 space-y-4 border-t border-border/70 pt-10"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <Badge variant="outline" className="gap-1.5 font-mono text-xs text-primary">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                TECHNICAL READING
              </Badge>
              <h2 id="portfolio-articles-heading" className="text-2xl font-bold tracking-tight">
                Related Technical Articles
              </h2>
            </div>
            <Link
              href="/blogs"
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              Browse All Articles <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {relatedPosts.map((post) => {
              const safePostUrl = trySanitizeHttpUrl(post.url);
              if (!safePostUrl) return null;
              const excerpt = stripHtmlToPlainText(post.content).slice(0, 150);
              return (
                <Card key={post.id} className="flex flex-col justify-between border-border/80">
                  <CardHeader className="pb-2">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {post.published.slice(0, 10)}
                    </span>
                    <CardTitle as="h3" className="line-clamp-2 text-base leading-snug">
                      {post.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    {excerpt && (
                      <p className="line-clamp-3 leading-relaxed text-muted-foreground">
                        {excerpt}...
                      </p>
                    )}
                    <a
                      href={safePostUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      Read on blogs.redwan.work
                      <span className="sr-only">: {post.title}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {/* Sibling Case Studies & Conversion CTA */}
      {relatedStudies.length > 0 && (
        <section
          aria-labelledby="more-case-studies-heading"
          className="mt-12 space-y-4 border-t border-border/70 pt-10"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="more-case-studies-heading" className="text-2xl font-bold tracking-tight">
              More Case Studies
            </h2>
            <Link
              href="/portfolio"
              className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
            >
              View Full Portfolio <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {relatedStudies.map((sibling) => (
              <Card key={sibling.slug} className="flex flex-col justify-between border-border/80">
                <CardHeader className="pb-2">
                  <span className="font-mono text-xs font-bold text-primary">{sibling.code}</span>
                  <CardTitle as="h3" className="text-base leading-snug">
                    {sibling.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <p className="line-clamp-3 leading-relaxed text-muted-foreground">
                    {sibling.summary}
                  </p>
                  <Link
                    href={`/portfolio/${sibling.slug}`}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    Read Case Study
                    <span className="sr-only">: {sibling.title}</span>
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}

      <div className="mt-12 flex flex-col items-start justify-between gap-4 rounded-2xl border border-border/80 bg-card/85 p-6 sm:flex-row sm:items-center">
        <div className="space-y-1">
          <h2 className="text-lg font-bold tracking-tight">
            Planning a Similar Security or Engineering Engagement?
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            Review fixed-scope packages or request a tailored milestone proposal for your architecture.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button asChild size="sm" className="gap-1.5 rounded-full">
            <Link href={`/services/${study.relatedServiceSlug}`}>
              Explore Service
              {relatedService ? <span className="sr-only">: {relatedService.title}</span> : null}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="rounded-full">
            <Link href={`/contact?service=${study.relatedServiceSlug}`} rel="nofollow">
              Request Proposal
              {relatedService ? (
                <span className="sr-only"> for {relatedService.title}</span>
              ) : null}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
