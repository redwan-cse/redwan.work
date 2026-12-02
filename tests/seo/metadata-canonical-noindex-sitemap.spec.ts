import { expect, test } from '@playwright/test';

const CANONICAL_ORIGIN = (process.env.NEXT_PUBLIC_SITE_URL || 'https://redwan.work').replace(
  /\/$/,
  ''
);

const PUBLIC_INDEXABLE_ROUTES = [
  { path: '/', expectedCanonical: `${CANONICAL_ORIGIN}` },
  { path: '/services', expectedCanonical: `${CANONICAL_ORIGIN}/services` },
  { path: '/portfolio', expectedCanonical: `${CANONICAL_ORIGIN}/portfolio` },
  { path: '/blogs', expectedCanonical: `${CANONICAL_ORIGIN}/blogs` },
  { path: '/resume', expectedCanonical: `${CANONICAL_ORIGIN}/resume` },
  { path: '/contact', expectedCanonical: `${CANONICAL_ORIGIN}/contact` },
  { path: '/privacy', expectedCanonical: `${CANONICAL_ORIGIN}/privacy` },
  { path: '/tos', expectedCanonical: `${CANONICAL_ORIGIN}/tos` },
];

test.describe('Search Engine Optimization, Canonical Pagination, Private Noindex & Verified Identity', () => {
  test('[PUBLIC-METADATA] emits unique titles, descriptions, self-referencing canonicals, og:url, and valid JSON-LD on all public routes', async ({
    page,
  }) => {
    const seenTitles = new Set<string>();
    const seenDescriptions = new Set<string>();

    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `Status for ${route.path}`).toBe(200);

      const title = (await page.title()).trim();
      expect(title.length, `Title length on ${route.path}`).toBeGreaterThan(10);
      expect(
        title,
        `Duplicate brand suffix in title on ${route.path}`
      ).not.toMatch(/Md\. Redwan Ahmed.*Md\. Redwan Ahmed/);
      expect(seenTitles.has(title), `Duplicate title "${title}" on ${route.path}`).toBe(false);
      seenTitles.add(title);

      const twitterCard = await page.locator('meta[name="twitter:card"]').getAttribute('content');
      expect(twitterCard, `twitter:card on ${route.path}`).toBe('summary_large_image');

      const description = await page
        .locator('meta[name="description"]')
        .getAttribute('content');
      expect(description && description.trim().length > 30, `Description on ${route.path}`).toBe(
        true
      );
      expect(
        seenDescriptions.has(description!),
        `Duplicate meta description on ${route.path}`
      ).toBe(false);
      seenDescriptions.add(description!);

      const canonicalHref = await page
        .locator('link[rel="canonical"]')
        .getAttribute('href');
      const normalizedCanonical = canonicalHref?.replace(/\/$/, '') ?? '';
      const expectedNormalized = route.expectedCanonical.replace(/\/$/, '');
      expect(normalizedCanonical, `Canonical on ${route.path}`).toBe(expectedNormalized);

      const ogUrl = await page.locator('meta[property="og:url"]').getAttribute('content');
      expect(ogUrl?.replace(/\/$/, ''), `og:url on ${route.path}`).toBe(expectedNormalized);

      const robotsMeta =
        (await page.locator('meta[name="robots"]').getAttribute('content')) ?? '';
      expect(robotsMeta.toLowerCase()).not.toContain('noindex');
    }

    // Validate root JSON-LD @graph (Person + ProfessionalService)
    await page.goto('/');
    const jsonLdRaw = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent();
    expect(jsonLdRaw).toBeTruthy();
    const parsedJsonLd = JSON.parse(jsonLdRaw!) as {
      '@context': string;
      '@graph': Array<Record<string, unknown>>;
    };
    expect(parsedJsonLd['@context']).toBe('https://schema.org');
    expect(Array.isArray(parsedJsonLd['@graph'])).toBe(true);
    expect(parsedJsonLd['@graph'].some((node) => node['@type'] === 'Person')).toBe(true);
    expect(parsedJsonLd['@graph'].some((node) => node['@type'] === 'ProfessionalService')).toBe(
      true
    );
  });

  test('[PAGINATION-CANONICAL] canonicalizes /blogs pagination with 308 on ?page=1 and HTTP 404 + noindex on out-of-range or invalid pages', async ({
    request,
    page,
  }) => {
    // Explicit ?page=1 permanently redirects (308) to canonical /blogs
    const page1Redirect = await request.get('/blogs?page=1', { maxRedirects: 0 });
    expect(page1Redirect.status()).toBe(308);
    expect(page1Redirect.headers()['location']).toBe('/blogs');

    // Page 1 default & explicit ?page=1 canonicalize to /blogs
    for (const url of ['/blogs', '/blogs?page=1']) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
      expect(canonical).toBe(`${CANONICAL_ORIGIN}/blogs`);
      const robots = (await page.locator('meta[name="robots"]').getAttribute('content')) ?? '';
      expect(robots.toLowerCase()).not.toContain('noindex');
    }

    // Page 2 (12 fixture posts -> 10 on page 1 [1 featured + 9 grid], 2 on page 2) self-canonicalizes to /blogs?page=2
    await page.goto('/blogs?page=2', { waitUntil: 'domcontentloaded' });
    const page2Canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(page2Canonical).toBe(`${CANONICAL_ORIGIN}/blogs?page=2`);
    const page2Robots = (await page.locator('meta[name="robots"]').getAttribute('content')) ?? '';
    expect(page2Robots.toLowerCase()).not.toContain('noindex');

    // Out-of-range (?page=99) and invalid (?page=0, ?page=abc) return HTTP 404 and emit noindex
    for (const invalidUrl of ['/blogs?page=99', '/blogs?page=0', '/blogs?page=abc']) {
      const response = await page.goto(invalidUrl, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `Expected HTTP 404 on ${invalidUrl}`).toBe(404);
      const robots = (await page.locator('meta[name="robots"]').getAttribute('content')) ?? '';
      expect(robots.toLowerCase(), `Expected noindex on ${invalidUrl}`).toContain('noindex');
    }
  });

  test('[PRIVATE-NOINDEX] protects admin, portal, auth, and API surfaces with X-Robots-Tag noindex and robots.txt disallow rules', async ({
    request,
    page,
  }) => {
    const privateEndpoints = [
      '/admin',
      '/portal',
      '/login',
      '/register',
      '/mfa',
      '/reset-password',
      '/auth/callback',
      '/invite/accept',
      '/api/contact',
    ];

    for (const endpoint of privateEndpoints) {
      const res = await request.get(endpoint, { maxRedirects: 0 });
      const xRobots = (res.headers()['x-robots-tag'] ?? '').toLowerCase();
      expect(xRobots, `X-Robots-Tag missing on ${endpoint}`).toContain('noindex');
      expect(xRobots, `nofollow missing on ${endpoint}`).toContain('nofollow');
    }

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    const loginMetaRobots =
      (await page.locator('meta[name="robots"]').getAttribute('content')) ?? '';
    expect(loginMetaRobots.toLowerCase()).toContain('noindex');

    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robotsTxt = await robotsRes.text();
    for (const disallowed of [
      '/admin',
      '/portal',
      '/api',
      '/auth/callback',
      '/login',
      '/register',
      '/mfa',
      '/reset-password',
      '/invite',
    ]) {
      expect(robotsTxt).toContain(`Disallow: ${disallowed}`);
    }
    expect(robotsTxt).toContain(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`);
  });

  test('[SITEMAP-STABILITY] generates deterministic sitemap.xml across repeated requests with only canonical public URLs', async ({
    request,
  }) => {
    const firstRes = await request.get('/sitemap.xml');
    expect(firstRes.status()).toBe(200);
    const firstXml = await firstRes.text();

    await new Promise((r) => setTimeout(r, 150));

    const secondRes = await request.get('/sitemap.xml');
    expect(secondRes.status()).toBe(200);
    const secondXml = await secondRes.text();

    // Byte-for-byte identical across time (no new Date() drift)
    expect(secondXml).toBe(firstXml);

    const locs = Array.from(firstXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
    expect(new Set(locs).size).toBe(locs.length);
    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      expect(locs).toContain(route.expectedCanonical);
    }
    expect(locs.some((loc) => loc.startsWith(`${CANONICAL_ORIGIN}/services/`))).toBe(true);
    expect(locs.some((loc) => loc.startsWith(`${CANONICAL_ORIGIN}/portfolio/`))).toBe(true);

    for (const loc of locs) {
      expect(loc.startsWith(CANONICAL_ORIGIN)).toBe(true);
      expect(loc).not.toMatch(/\/(admin|portal|login|mfa|reset-password|invite|api)(\/|$)/);
      const pathPart = loc.slice(CANONICAL_ORIGIN.length) || '/';
      const checkRes = await request.get(pathPart);
      expect(checkRes.status(), `Sitemap URL ${pathPart} must return 200`).toBe(200);
    }
  });

  test('[IDENTITY-CONSISTENCY] presents verified Md. Redwan Ahmed identity and EC-Council C|EH credential without fabricated testimonials', async ({
    request,
    page,
  }) => {
    const publicCheckRoutes = ['/', '/services', '/portfolio', '/resume', '/contact'];

    for (const route of publicCheckRoutes) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      const html = await page.content();

      expect(html).not.toContain('info@redwan.work');
      expect(html).not.toContain('Sarah Johnson');
      expect(html).not.toContain('Michael Chen');
    }

    // Home page hero CTA excludes redundant Client Portal button and showcases Q1 Scopus (no IEEE badge)
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const homeHero = page.locator('main section').first();
    await expect(homeHero.getByRole('link', { name: /Explore Services & Packages/i })).toBeVisible();
    await expect(homeHero.getByRole('link', { name: /Request Custom Proposal/i })).toBeVisible();
    expect(await homeHero.getByRole('link', { name: /Client Portal/i }).count()).toBe(0);
    expect((await homeHero.textContent()) ?? '').not.toContain('Q1 / IEEE');

    await page.goto('/resume', { waitUntil: 'domcontentloaded' });
    const resumeText = (await page.locator('main').textContent()) ?? '';
    expect(resumeText).toContain('Md. Redwan Ahmed');
    expect(resumeText).toContain('contact@redwan.work');
    const resumeMainText = await page.locator('main').innerText();
    expect(resumeMainText).toContain('Founder & CEO, Fast Cyber Defense');
    expect(resumeMainText).toContain(
      'Certified Ethical Hacker (C|EH) · Offensive Security & Full-Stack/Cloud Architect · Researcher'
    );
    expect(resumeMainText).not.toContain('Q1 Scopus Researcher');
    expect(resumeMainText).not.toContain('Q1 IEEE Researcher');
    expect(resumeMainText).not.toContain('Q1 Scopus & IEEE Author');
    expect(resumeMainText).toContain('IEEE CS BDC SYMPOSIUM 2024');

    const techSkillsText = await page.locator('#skills').innerText();
    expect(techSkillsText).toContain('Full-Stack, Databases & Programming');
    expect(techSkillsText).toContain('Linux System & Server Administration (Ubuntu, CentOS)');
    expect(techSkillsText).toContain('Nginx & Heroku');
    expect(techSkillsText).not.toContain('Soft Skills');
    expect(techSkillsText).not.toContain('Other Skills');
    expect(resumeText).toContain('CentOS Linux system and server administration');

    const additionalSkillsText = await page.locator('#additional-skills').innerText();
    expect(additionalSkillsText).toContain('Additional Skills');
    expect(additionalSkillsText).toContain('Soft & Leadership Skills');
    expect(additionalSkillsText).toContain('Workplace & Productivity Tools');
    expect(additionalSkillsText).toContain('Microsoft Office Suite (Word, Excel, PowerPoint)');
    expect(resumeText).toContain('Certified Ethical Hacker (C|EH)');
    expect(resumeText).toContain('ECC8126370954');
    expect(resumeText).toContain('CCEP');
    expect(resumeText).toContain('CNSP');
    expect(resumeText).toContain('CAP');
    expect(resumeText).toContain('Founder & CEO');
    expect(resumeText).toContain('Fast Cyber Defense');
    expect(resumeText).toContain('2022 · CGPA: 2.88/4.0');
    expect(resumeText).toContain('2020 · CGPA: 3.15/4.00');
    expect(resumeText).toContain('2016 · GPA: 4.83/5.0');
    expect(resumeText).toContain('2014 · GPA: 4.56/5.0');
    expect(resumeText).toContain('abulayek@yahoo.com');
    expect(resumeText).toContain('Dr. Md. Manowarul Islam');
    expect(resumeText).toContain('manowar@cse.jnu.ac.bd');
    expect(resumeText).not.toContain('Uzzal');
    // Scholar URLs are rendered purely as hyperlinks on professor names, never printed visibly
    expect(resumeText).not.toContain('scholar.google.com');

    // Resume <main> has no Upwork link while academic reference names link cleanly to Google Scholar
    const resumeUpworkLinks = await page
      .locator('main a[href*="upwork.com"]')
      .count();
    expect(resumeUpworkLinks).toBe(0);
    await expect(
      page.getByRole('link', { name: 'Prof. Dr. Md. Abu Layek — Google Scholar Profile' })
    ).toHaveAttribute(
      'href',
      'https://scholar.google.com/citations?user=pDEC0p4AAAAJ&hl=en'
    );
    await expect(
      page.getByRole('link', { name: 'Dr. Md. Manowarul Islam — Google Scholar Profile' })
    ).toHaveAttribute(
      'href',
      'https://scholar.google.com/citations?user=MBF7Y_4AAAAJ&hl=en'
    );

    const footerText = (await page.locator('footer').textContent()) ?? '';
    expect(footerText).not.toContain('Command Center');
    expect(footerText).toContain('Q1 Scopus Researcher');
    expect(footerText).not.toContain('Q1 Scopus & IEEE');

    // Floating WhatsApp widget removed; Back-to-Top reveals after scrolling >350px
    expect(await page.locator('a[aria-label="Chat on WhatsApp"]').count()).toBe(0);
    await page.evaluate(() => window.scrollTo(0, 800));
    const backToTopBtn = page.getByRole('button', { name: 'Back to top' });
    await expect(backToTopBtn).toBeVisible();
    await backToTopBtn.click();
    await expect
      .poll(
        async () => page.evaluate(() => Math.round(window.scrollY)),
        { timeout: 10000 }
      )
      .toBeLessThan(50);

    // /blogs page 1 fills featured + 9 grid cards, strips embedded CSS and heading-anchor #, and hides intro paragraph when TOC is present
    await page.goto('/blogs', { waitUntil: 'domcontentloaded' });
    const blogsMainText = (await page.locator('main').textContent()) ?? '';
    expect(blogsMainText).not.toContain('.code-block-wrap');
    expect(blogsMainText).not.toContain('Architecture Overview#');
    expect(blogsMainText).toContain('Showing 1–10 of 12 articles');
    expect(await page.locator('main article, main .grid > div').count()).toBeGreaterThanOrEqual(9);

    await page.getByRole('button', { name: /Quick Preview/i }).first().click();
    const previewDialog = page.getByRole('dialog');
    await expect(previewDialog).toBeVisible();
    const dialogText = (await previewDialog.textContent()) ?? '';
    expect(dialogText).toContain('Table of Contents');
    expect(dialogText).toContain('Architecture Overview');
    expect(dialogText).toContain('Key Hardening Controls');
    expect(dialogText).not.toContain('.code-block-wrap');
    expect(dialogText).not.toContain('Practical analysis #1 covering');
    await page.keyboard.press('Escape');
    await expect(previewDialog).toBeHidden();

    // /api/blogs/preload warms live blog pages with X-Robots-Tag: noindex and validates page parameter
    const preloadRes = await request.get('/api/blogs/preload?page=1');
    expect(preloadRes.status()).toBe(200);
    expect(preloadRes.headers()['x-robots-tag']?.toLowerCase()).toContain('noindex');
    const preloadJson = await preloadRes.json();
    expect(preloadJson).toMatchObject({ ok: true, page: 1, totalItems: 12, totalPages: 2 });

    const badPreloadRes = await request.get('/api/blogs/preload?page=0');
    expect(badPreloadRes.status()).toBe(400);
  });

  test('[GEO-AND-AEO] serves /llms.txt, /llms-full.txt, AI crawler rules, and rich route-level JSON-LD + FAQ schemas without placeholder tokens', async ({
    request,
    page,
  }) => {
    // 1. /llms.txt and /llms-full.txt return clean Markdown with verified identity and DOI citations
    const llmsRes = await request.get('/llms.txt');
    expect(llmsRes.status()).toBe(200);
    expect(llmsRes.headers()['content-type'] ?? '').toContain('text/markdown');
    const llmsBody = await llmsRes.text();
    expect(llmsBody).toContain('Md. Redwan Ahmed');
    expect(llmsBody).toContain('ECC8126370954');
    expect(llmsBody).toContain('10.1016/j.ijcce.2024.04.002');
    expect(llmsBody).toContain('/llms-full.txt');

    const llmsFullRes = await request.get('/llms-full.txt');
    expect(llmsFullRes.status()).toBe(200);
    expect(llmsFullRes.headers()['content-type'] ?? '').toContain('text/markdown');
    const llmsFullBody = await llmsFullRes.text();
    expect(llmsFullBody).toContain('## Service Catalog & Packages');
    expect(llmsFullBody).toContain('## Frequently Asked Questions');

    // 2. /robots.txt explicitly allows AI crawlers & llms.txt alongside private disallows
    const robotsRes = await request.get('/robots.txt');
    const robotsTxt = await robotsRes.text();
    expect(robotsTxt).toContain('OAI-SearchBot');
    expect(robotsTxt).toContain('Claude-SearchBot');
    expect(robotsTxt).toContain('PerplexityBot');
    expect(robotsTxt).toContain('ClaudeBot');
    expect(robotsTxt).toContain('Allow: /llms.txt');

    // 3. Home advertises llms.txt discovery link and never emits placeholder "..." verification meta
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const llmsLinkHref = await page
      .locator('link[rel="alternate"][type="text/markdown"]')
      .getAttribute('href');
    expect(llmsLinkHref).toContain('/llms.txt');
    const googleMetaLocator = page.locator('meta[name="google-site-verification"]');
    if ((await googleMetaLocator.count()) > 0) {
      expect(await googleMetaLocator.getAttribute('content')).not.toBe('...');
    }

    // 4. /services renders visible FAQ section matching OfferCatalog + FAQPage + BreadcrumbList JSON-LD
    await page.goto('/services', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: 'Frequently Asked Questions' })
    ).toBeVisible();
    const servicesSchemas = await page
      .locator('script[type="application/ld+json"]')
      .allTextContents();
    const joinedServicesSchemas = servicesSchemas.join('\n');
    expect(joinedServicesSchemas).toContain('"OfferCatalog"');
    expect(joinedServicesSchemas).toContain('"FAQPage"');
    expect(joinedServicesSchemas).toContain('"BreadcrumbList"');

    // 5. /resume emits ProfilePage + ScholarlyArticle DOI JSON-LD; /portfolio emits CollectionPage
    await page.goto('/resume', { waitUntil: 'domcontentloaded' });
    const resumeSchemas = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).join('\n');
    expect(resumeSchemas).toContain('"ProfilePage"');
    expect(resumeSchemas).toContain('"ScholarlyArticle"');
    expect(resumeSchemas).toContain('10.1016/j.ijcce.2024.04.002');

    await page.goto('/portfolio', { waitUntil: 'domcontentloaded' });
    const portfolioSchemas = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).join('\n');
    expect(portfolioSchemas).toContain('"CollectionPage"');

    // 6. R2-backed /resume.pdf endpoint serves the stored PDF with canonical Link header
    const pdfInlineRes = await request.get('/resume.pdf');
    expect(pdfInlineRes.status()).toBe(200);
    expect(pdfInlineRes.headers()['content-type'] ?? '').toContain('application/pdf');
    expect(pdfInlineRes.headers()['content-disposition'] ?? '').toContain('inline; filename="Md_Redwan_Ahmed_Resume.pdf"');
    expect(pdfInlineRes.headers()['x-robots-tag'] ?? '').toContain('index, follow');
    expect(pdfInlineRes.headers()['link'] ?? '').toContain(`rel="canonical"`);
    expect(pdfInlineRes.headers()['x-resume-storage']).toBe('r2-public');
    const pdfBuf = await pdfInlineRes.body();
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    const pdfDownloadRes = await request.get('/resume.pdf?download=1');
    expect(pdfDownloadRes.status()).toBe(200);
    expect(pdfDownloadRes.headers()['content-disposition'] ?? '').toContain(
      'attachment; filename="Md_Redwan_Ahmed_Resume.pdf"'
    );

    // 7. SSR initial HTML delivers real catalog & case-study links without Suspense skeleton bailout
    const [homeHtml, servicesHtml, portfolioHtml] = await Promise.all([
      request.get('/').then((r) => r.text()),
      request.get('/services').then((r) => r.text()),
      request.get('/portfolio').then((r) => r.text()),
    ]);
    expect(servicesHtml).not.toContain('Loading service catalog');
    expect(servicesHtml).toContain('href="/services/vapt-penetration-testing"');
    expect(portfolioHtml).not.toContain('Loading case studies');
    expect(portfolioHtml).toContain('href="/portfolio/vapt-fintech-api"');
    expect(homeHtml).toContain('href="/services/vapt-penetration-testing"');
    expect(homeHtml).toContain('href="/portfolio/vapt-fintech-api"');

    // 8. Dynamic detail routes and /contact emit structured JSON-LD & clean single-brand titles
    await page.goto('/services/vapt-penetration-testing', { waitUntil: 'domcontentloaded' });
    expect(await page.title()).not.toMatch(/Md\. Redwan Ahmed.*Md\. Redwan Ahmed/);
    const svcDetailSchemas = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).join('\n');
    expect(svcDetailSchemas).toContain('"OfferCatalog"');
    expect(svcDetailSchemas).toContain('"@type":"Service"');

    await page.goto('/portfolio/vapt-fintech-api', { waitUntil: 'domcontentloaded' });
    expect(await page.title()).not.toMatch(/Md\. Redwan Ahmed.*Md\. Redwan Ahmed/);
    const caseStudySchemas = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).join('\n');
    expect(caseStudySchemas).toContain('"@type":"CreativeWork"');
    expect(caseStudySchemas).toContain('"datePublished"');

    await page.goto('/contact', { waitUntil: 'domcontentloaded' });
    const contactSchemas = (
      await page.locator('script[type="application/ld+json"]').allTextContents()
    ).join('\n');
    expect(contactSchemas).toContain('"@type":"ContactPage"');

    // 9. Dynamic 1200x630 Open Graph PNG routes respond with 200 image/png
    for (const ogPath of [
      '/opengraph-image',
      '/services/vapt-penetration-testing/opengraph-image',
      '/portfolio/vapt-fintech-api/opengraph-image',
    ]) {
      const ogRes = await request.get(ogPath);
      expect(ogRes.status(), `OG image status for ${ogPath}`).toBe(200);
      expect(ogRes.headers()['content-type'] ?? '', `OG content-type for ${ogPath}`).toContain(
        'image/png'
      );
    }
  });

  test('[SERVICE-DEPTH-AND-LINK-HYGIENE] renders unique service playbooks, FAQPage JSON-LD, sibling cross-links, and nofollow private links', async ({
    page,
  }) => {
    const targetServices = [
      {
        slug: 'siem-security-monitoring',
        expectedFaqSnippet: 'Wazuh',
      },
      {
        slug: 'executive-tech-support-recovery',
        expectedFaqSnippet: 'SPF/DKIM/DMARC',
      },
    ];

    for (const target of targetServices) {
      const res = await page.goto(`/services/${target.slug}`, { waitUntil: 'domcontentloaded' });
      expect(res?.status(), `Status for /services/${target.slug}`).toBe(200);

      await expect(
        page.getByRole('heading', { name: 'Who This Service Is Built For' })
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'How Delivery Works Step by Step' })
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Explore Related Services' })
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: /Frequently Asked Questions/i })
      ).toBeVisible();

      const mainText = (await page.locator('main').textContent()) ?? '';
      expect(mainText).toContain(target.expectedFaqSnippet);

      const schemas = (
        await page.locator('script[type="application/ld+json"]').allTextContents()
      ).join('\n');
      expect(schemas).toContain('"@type":"BreadcrumbList"');
      expect(schemas).toContain('"@type":"Service"');
      expect(schemas).toContain('"@type":"FAQPage"');

      // Every public link to /portal on the service detail page must carry rel="nofollow"
      const portalLinks = page.locator('a[href^="/portal"]');
      const portalLinkCount = await portalLinks.count();
      expect(portalLinkCount).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < portalLinkCount; i++) {
        const rel = (await portalLinks.nth(i).getAttribute('rel')) ?? '';
        expect(rel, `Portal link #${i} on /services/${target.slug} missing nofollow`).toContain(
          'nofollow'
        );
      }

      // Related technical articles link out cleanly without nofollow
      const blogLinks = page.locator('a:has-text("Read on blogs.redwan.work")');
      const blogLinkCount = await blogLinks.count();
      expect(blogLinkCount).toBeGreaterThanOrEqual(1);
      const firstBlogRel = (await blogLinks.first().getAttribute('rel')) ?? '';
      expect(firstBlogRel).toContain('noopener');
      expect(firstBlogRel).not.toContain('nofollow');
    }

    // Public header/CTA/legal links pointing to /portal or /register must carry rel="nofollow"
    for (const check of [
      { path: '/', selector: 'a[href^="/portal"]' },
      { path: '/services', selector: 'a[href^="/portal"]' },
      { path: '/contact', selector: 'a[href^="/portal"]' },
      { path: '/privacy', selector: 'a[href^="/portal"], a[href="/register"]' },
    ]) {
      await page.goto(check.path, { waitUntil: 'domcontentloaded' });
      const links = page.locator(check.selector);
      const count = await links.count();
      expect(count, `Expected private CTA links on ${check.path}`).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < count; i++) {
        const rel = (await links.nth(i).getAttribute('rel')) ?? '';
        expect(rel, `Private link #${i} on ${check.path} missing nofollow`).toContain('nofollow');
      }
    }

    // Portfolio detail pages cross-link sibling case studies cleanly
    await page.goto('/portfolio/vapt-fintech-api', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'More Case Studies' })).toBeVisible();
    const siblingStudyLinks = await page
      .locator('section[aria-labelledby="more-case-studies-heading"] a[href^="/portfolio/"]')
      .count();
    expect(siblingStudyLinks).toBeGreaterThanOrEqual(2);
  });

  test('[UBERSUGGEST-SEO-V8] emits unique blog pagination descriptions, concise <=60c titles, enriched case-study depth, and nofollow on parameterized filter/prefill links', async ({
    page,
  }) => {
    // 1. /blogs and /blogs?page=2 emit distinct meta descriptions (eliminating pagination duplicates)
    await page.goto('/blogs', { waitUntil: 'domcontentloaded' });
    const blogsPage1Desc = (
      await page.locator('meta[name="description"]').getAttribute('content')
    )?.trim();
    await page.goto('/blogs?page=2', { waitUntil: 'domcontentloaded' });
    const blogsPage2Desc = (
      await page.locator('meta[name="description"]').getAttribute('content')
    )?.trim();
    expect(blogsPage1Desc).toBeTruthy();
    expect(blogsPage2Desc).toBeTruthy();
    expect(blogsPage2Desc).not.toBe(blogsPage1Desc);
    expect(blogsPage2Desc).toContain('Page 2 of 2');
    expect(blogsPage2Desc!.length).toBeLessThanOrEqual(160);

    // 2. All core public routes + representative service & portfolio detail pages stay within 35..60 chars title length
    const titleAuditRoutes = [
      ...PUBLIC_INDEXABLE_ROUTES.map((r) => r.path),
      '/services/vapt-penetration-testing',
      '/services/siem-security-monitoring',
      '/services/executive-tech-support-recovery',
      '/portfolio/vapt-fintech-api',
      '/portfolio/enterprise-client-crm-portal',
      '/portfolio/opsec-fingerprint-proxy-engineering',
    ];
    for (const routePath of titleAuditRoutes) {
      const res = await page.goto(routePath, { waitUntil: 'domcontentloaded' });
      expect(res?.status(), `HTTP 200 on ${routePath}`).toBe(200);
      const title = (await page.title()).trim();
      expect(
        title.length,
        `Title too short on ${routePath}: "${title}" (${title.length}c)`
      ).toBeGreaterThanOrEqual(35);
      expect(
        title.length,
        `Title too long on ${routePath}: "${title}" (${title.length}c)`
      ).toBeLessThanOrEqual(60);
      const desc = (await page.locator('meta[name="description"]').getAttribute('content')) ?? '';
      expect(
        desc.length,
        `Description too long on ${routePath} (${desc.length}c)`
      ).toBeLessThanOrEqual(160);
    }

    // 3. Portfolio case-study detail page renders substantial delivery methodology, related articles, and clean hash contact prefill link
    await page.goto('/portfolio/vapt-fintech-api', { waitUntil: 'domcontentloaded' });
    await expect(
      page.locator('section[aria-labelledby="engagement-governance-heading"]')
    ).toBeVisible();
    await expect(
      page.locator('section[aria-labelledby="portfolio-articles-heading"]')
    ).toBeVisible();
    const mainWords = ((await page.locator('main').textContent()) ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    expect(mainWords, 'Case study main text word count').toBeGreaterThanOrEqual(300);

    expect(await page.locator('a[href^="/contact?service="]').count()).toBe(0);
    const portfolioHashContactLinks = page.locator('a[href^="/contact#service="]');
    expect(await portfolioHashContactLinks.count()).toBeGreaterThanOrEqual(1);
    expect((await portfolioHashContactLinks.first().getAttribute('rel')) ?? '').not.toContain(
      'nofollow'
    );

    // 4. Clean hash pre-selection links (/services#pillar-..., /contact#service=...) avoid crawl-blocked nofollow attributes while preserving client filter/prefill UX
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(await page.locator('a[href^="/services?pillar="]').count()).toBe(0);
    const pillarHashLinks = page.locator('a[href^="/services#pillar-"]');
    const pillarCount = await pillarHashLinks.count();
    expect(pillarCount).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < pillarCount; i++) {
      const rel = (await pillarHashLinks.nth(i).getAttribute('rel')) ?? '';
      expect(rel, `Clean hash pillar link #${i} should not carry nofollow`).not.toContain(
        'nofollow'
      );
    }

    await page.goto('/services#pillar-cybersecurity', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#pillar-cybersecurity')).toHaveAttribute('aria-pressed', 'true');
    expect(await page.locator('a[href^="/contact?service="]').count()).toBe(0);
    const serviceHashContactLinks = page.locator('a[href^="/contact#service="]');
    expect(await serviceHashContactLinks.count()).toBeGreaterThanOrEqual(1);
    expect((await serviceHashContactLinks.first().getAttribute('rel')) ?? '').not.toContain(
      'nofollow'
    );

    await page.goto('/contact#service=vapt-penetration-testing&tier=custom', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.locator('#serviceSelect')).toContainText(/Penetration Testing/i);
  });
});
