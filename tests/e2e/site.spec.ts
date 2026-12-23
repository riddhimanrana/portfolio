import { expect, test, type Page } from "@playwright/test";

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

// Astro drops the `ssr` attribute from an <astro-island> once it hydrates.
// Interactions must wait for that or clicks land before React attaches handlers.
const hydrated = (page: Page, componentFile: string) =>
  page.locator(`astro-island[component-url*="${componentFile}"]:not([ssr])`).first().waitFor();

test.describe("shell", () => {
  test("home renders hero, static sections and no console errors", async ({ page }) => {
    const errors: string[] = [];
    const missing: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      // Resource 404s are tracked by URL below; the console line has no URL.
      if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource"))
        errors.push(msg.text());
    });
    page.on("response", (res) => {
      const url = new URL(res.url());
      // /ingest (PostHog proxy) and /_vercel (Speed Insights) exist on Vercel only.
      const vercelOnly = /^\/(ingest|_vercel)\//.test(url.pathname);
      if (res.status() >= 400 && !vercelOnly) missing.push(url.pathname);
    });

    await page.goto("/");
    await expect(page).toHaveTitle(/Riddhiman Rana/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("riddhiman");
    await expect(page.getByRole("heading", { name: "Top awards" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Work experience" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Products" })).toBeVisible();

    // Static links styled through buttonVariants() (asChild does not work from .astro).
    await expect(page.getByRole("link", { name: "Projects", exact: true }).first()).toHaveClass(/bg-primary/);
    await expect(page.getByRole("link", { name: /Resume/ })).toHaveClass(/border/);

    // Hero entrance signals the navbar (liquid glass waits on it).
    await expect
      .poll(() => page.evaluate(() => (window as any).__portfolioHeroMotionDone === true))
      .toBe(true);

    expect(missing, `missing resources:\n${missing.join("\n")}`).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("home features the four selected awards in order", async ({ page }) => {
    await page.goto("/");
    const awards = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Top awards", exact: true }),
    });
    await expect(awards.getByRole("heading", { level: 3 })).toHaveText([
      "Math Kangaroo International Camp",
      "USAAIO Round 1 Honor Roll",
      "USACO Platinum",
      "AIME ×2",
    ]);
    await expect(awards.getByRole("link", { name: /AIME ×2/ })).toHaveAttribute(
      "href",
      "/awards?id=aime-2026",
    );
    await expect(awards.getByText("132/150 2025 AMC 10, 103.5/150 2026 AMC 12")).toBeVisible();
  });

  test("nav links reach every page with the right title", async ({ page }) => {
    await page.goto("/");
    const routes: Array<[string, RegExp]> = [
      ["/projects", /^Projects \|/],
      ["/blog", /^Blog \|/],
      ["/awards", /^Awards \|/],
      ["/ideology", /^Ideology \|/],
    ];
    for (const [path, title] of routes) {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      await expect(page.locator("header .nav-capsule")).toBeVisible();
    }
  });

  test("unknown route serves the 404 page", async ({ page }) => {
    const response = await page.goto("/definitely-not-a-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page Not Found" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Go Home/ })).toHaveAttribute("href", "/");
  });

  test("theme toggle flips the html class and persists across navigation", async ({ page }) => {
    await page.goto("/ideology");
    const html = page.locator("html");
    await expect(html).toHaveClass(/dark/); // default theme is dark
    await hydrated(page, "navbar");

    if (isMobile(page)) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page.getByRole("button", { name: "Toggle theme" }).click();
    } else {
      await page.locator("header").getByRole("button", { name: "Settings" }).click();
      await page.getByRole("button", { name: /Switch to light/ }).click();
    }
    await expect(html).not.toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("light");

    await page.goto("/projects");
    await expect(html).not.toHaveClass(/dark/);
  });

  test("mobile sheet lists navigation and closes on selection", async ({ page }) => {
    test.skip(!isMobile(page), "mobile only");
    await page.goto("/");
    await hydrated(page, "navbar");
    await page.getByRole("button", { name: "Open navigation" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Riddhiman Rana");
    await dialog.getByRole("link", { name: "awards" }).click();
    await expect(page).toHaveURL(/\/awards$/);
  });
});

test.describe("work experience", () => {
  test("groups roles under one employer and keeps each role expandable", async ({ page }) => {
    await page.goto("/#experience");
    const vela = page.getByRole("region", { name: "Vela", exact: true });
    await expect(vela).toBeInViewport();
    await hydrated(page, "work-experience");
    await expect(page.getByRole("heading", { name: "Vela", exact: true })).toHaveCount(1);
    await expect(page.getByRole("img", { name: "Vela logo", exact: true })).toHaveCount(1);
    await expect(vela).toContainText("Sep 2026 - Present");
    await expect(vela).toContainText("Jun 2025 - Aug 2026");
    await expect(vela.getByText(/\$7M seed round.*\$1\.3M pre-seed/)).toBeVisible();
    const founding = vela.getByRole("button", { name: /Founding Engineer, AI Infrastructure.*Part-time/ });
    const intern = vela.getByRole("button", { name: /Software Engineering Intern/ });
    await founding.click();
    await expect(vela.getByText(/DAG-based decision engine/)).toBeVisible();
    await expect(vela.getByText(/on-device computer vision.*50 Hz/)).toBeVisible();
    await expect(vela.getByText(/execution engine for enterprise AI agents/)).toBeHidden();
    await intern.click();
    await expect(founding).toHaveAttribute("aria-expanded", "true");
    await expect(intern).toHaveAttribute("aria-expanded", "true");
    await expect(vela.getByText(/inference routing across six language models/)).toBeVisible();

    const alphastar = page.getByRole("region", { name: "AlphaStar Academy", exact: true });
    await expect(page.getByRole("heading", { name: "AlphaStar Academy", exact: true })).toHaveCount(1);
    await expect(page.getByRole("img", { name: "AlphaStar Academy logo", exact: true })).toHaveCount(1);
    await alphastar.getByRole("button", { name: /CS Instructor, USACO Bronze/ }).click();
    await expect(alphastar).toContainText("Aug 2026 - May 2027");
    await expect(alphastar).toContainText("Aug 2025 - May 2026");
    await expect(alphastar.getByText("Teach USACO Bronze and algorithmic problem solving to gifted Bay Area students.", { exact: true })).toBeVisible();
  });
});

test.describe("liquid glass", () => {
  const glassReady = (page: Page) =>
    expect(page.locator("header .nav-capsule")).toHaveClass(/nav-capsule-liquid-active/, { timeout: 20_000 });

  test("accordion animations skip snapshots and scrolling refreshes once", async ({ page }) => {
    await page.goto("/");
    await glassReady(page);
    const vela = page.getByRole("region", { name: "Vela", exact: true });
    await vela.scrollIntoViewIfNeeded();
    await hydrated(page, "work-experience");
    await page.waitForTimeout(700);
    await glassReady(page);
    await page.evaluate(() => {
      const win = window as any;
      const original = win.html2canvas;
      win.__accordionCaptures = 0;
      win.html2canvas = (...args: unknown[]) => {
        win.__accordionCaptures++;
        return original(...args);
      };
    });

    const role = vela.getByRole("button", { name: /Founding Engineer/ });
    for (let i = 0; i < 4; i++) {
      await role.click();
      await page.waitForTimeout(400);
    }
    expect(await page.evaluate(() => (window as any).__accordionCaptures)).toBe(0);
    await expect(page.locator("header .nav-capsule")).not.toHaveClass(/nav-capsule-liquid-active/);
    await page.evaluate(() => window.scrollBy(0, 80));
    await glassReady(page);
    expect(await page.evaluate(() => (window as any).__accordionCaptures)).toBe(1);
  });

  test("reaches the ready state on a post, survives a theme switch, and toggles off and on", async ({ page }) => {
    test.skip(isMobile(page), "desktop only: the settings popover is hidden on mobile");
    await page.goto("/blog/escaping-icloud-photos");
    await glassReady(page);

    // The renderer's texture must match the page it refracts (eventually: the
    // page height can still settle right after the first capture, after which
    // liquidGL recaptures on its own).
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const r = (window as any).__liquidGLRenderer__;
            return Boolean(
              r &&
                Number.isFinite(r.scaleFactor) &&
                Math.abs(Math.round(document.body.scrollHeight * r.scaleFactor) - r.textureHeight) <= 2
            );
          }),
        { timeout: 10_000 }
      )
      .toBe(true);

    // Theme switch recaptures and comes back ready.
    await page.locator("header").getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: /Switch to light/ }).click();
    await glassReady(page);

    // Off: CSS glass. On: live again.
    await page.getByRole("button", { name: "Liquid glass" }).click();
    await expect(page.locator("header .nav-capsule")).toHaveClass(/nav-capsule-css-fallback/);
    await page.getByRole("button", { name: "Liquid glass" }).click();
    await glassReady(page);
    expect(await page.evaluate(() => localStorage.getItem("liquidgl-enabled"))).toBe("true");
  });

  test("home waits for the hero entrance and then reaches ready", async ({ page }) => {
    test.skip(isMobile(page), "desktop only");
    await page.goto("/");
    await expect
      .poll(() => page.evaluate(() => (window as any).__portfolioHeroMotionDone === true))
      .toBe(true);
    await glassReady(page);
  });

  test("snapshot texture blanks the navbar and includes the entrance-animated hero", async ({ page }) => {
    test.skip(isMobile(page), "desktop only");
    await page.goto("/");
    await glassReady(page);

    // Re-capture through the guarded html2canvas and inspect what the shader
    // will refract: nothing where the capsule sits, real content where the
    // hero copy sits.
    const bands = await page.evaluate(async () => {
      const r = (window as any).__liquidGLRenderer__;
      const win = window as any;
      const orig = win.html2canvas;
      let snap: HTMLCanvasElement | undefined;
      win.html2canvas = (el: HTMLElement, o: unknown) =>
        orig(el, o).then((c: HTMLCanvasElement) => ((snap = c), c));
      await r.captureSnapshot();
      win.html2canvas = orig;
      const s = r.scaleFactor as number;
      const ctx = snap!.getContext("2d")!;
      const visibleRatio = (rect: DOMRect) => {
        const d = ctx.getImageData(
          Math.round(rect.left * s),
          Math.round((rect.top + window.scrollY) * s),
          Math.max(1, Math.round(rect.width * s)),
          Math.max(1, Math.round(rect.height * s))
        ).data;
        let visible = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] > 10 && d[i] + d[i + 1] + d[i + 2] > 90) visible++;
        }
        return visible / (d.length / 4);
      };
      return {
        nav: visibleRatio(document.querySelector(".nav-capsule")!.getBoundingClientRect()),
        hero: visibleRatio(document.querySelector("h1.hero-fade")!.getBoundingClientRect()),
      };
    });
    expect(bands.nav).toBeLessThan(0.01);
    expect(bands.hero).toBeGreaterThan(0.05);
  });
});

test.describe("projects", () => {
  test("clicking a project opens its dialog with links", async ({ page }) => {
    await page.goto("/projects");
    await hydrated(page, "projects-page");
    await page.getByRole("heading", { name: "Let's Assist", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Let's Assist" })).toBeVisible();
    await expect(dialog.getByRole("link", { name: /Visit project/ })).toHaveAttribute(
      "href",
      /lets-assist/
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

test.describe("awards", () => {
  test("deep link selects the award and search filters the timeline", async ({ page }) => {
    await page.goto("/awards?id=usaco-platinum");
    await hydrated(page, "awards-page");
    if (isMobile(page)) {
      await expect(page.getByRole("dialog")).toContainText("USACO Platinum");
      await expect(page.getByRole("dialog").getByRole("img", { name: "USACO 2026 Gold result: certified 667/1000, rank 126, promoted to Platinum." })).toBeVisible();
      await page.keyboard.press("Escape");
    } else {
      await expect(page.locator("aside")).toContainText("USACO Platinum");
      await expect(page.locator("aside").getByRole("img", { name: "USACO 2026 Gold result: certified 667/1000, rank 126, promoted to Platinum." })).toBeVisible();
    }

    await page.getByPlaceholder("Search awards").fill("kangaroo");
    const rows = page.locator("main h3");
    await expect(rows).not.toHaveCount(0);
    for (const text of await rows.allInnerTexts()) {
      expect(text.toLowerCase()).toContain("kangaroo");
    }

    await page.getByPlaceholder("Search awards").fill("zzzz-no-match");
    await expect(page.getByText("No matching awards")).toBeVisible();
  });
});

test.describe("blog", () => {
  test("index lists posts newest first with read times", async ({ page }) => {
    await page.goto("/blog");
    const links = page.locator("main a[href^='/blog/']");
    expect(await links.count()).toBeGreaterThanOrEqual(6);
    await expect(links.first()).toContainText(/min read/);
  });

  test("post renders build-time code blocks, working copy button and TOC anchors", async ({
    page,
    context,
    browserName,
  }) => {
    // Clipboard permissions are a Chromium concept; other engines expose the
    // clipboard to page scripts without a grant (and reject these names).
    const canReadClipboard = browserName === "chromium";
    if (canReadClipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/blog/escaping-icloud-photos");
    await expect(page.getByRole("link", { name: /Back to blog/ })).toHaveClass(/border/);

    // Shiki output with dual-theme variables, no client markdown bundle.
    const firstBlock = page.locator(".code-block").first();
    await expect(firstBlock).toBeVisible();
    await expect(firstBlock.locator("pre.astro-code")).toHaveCount(1);
    const scripts = await page.locator("script[src]").evaluateAll((els) =>
      els.map((el) => (el as HTMLScriptElement).src)
    );
    expect(scripts.some((src) => /markdown|katex|highlighter/i.test(src))).toBe(false);

    // Fence meta title shows in the header.
    await expect(page.locator(".code-block-title", { hasText: "docker-compose.yml" }).first()).toBeVisible();

    // Copy button copies the code.
    const block = page.locator(".code-block", { hasText: "sudo apt update" }).first();
    await block.scrollIntoViewIfNeeded();
    await block.locator(".code-block-copy").click();
    await expect(block.locator(".code-block-copy")).toHaveClass(/copied/);
    if (canReadClipboard) {
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("sudo apt update");
    }

    // TOC links resolve to real heading ids in the article.
    if (!isMobile(page)) {
      const hrefs = await page.locator("aside nav a").evaluateAll((els) =>
        els.map((el) => (el as HTMLAnchorElement).getAttribute("href") ?? "")
      );
      expect(hrefs.length).toBeGreaterThan(3);
      for (const href of hrefs) {
        await expect(page.locator(`article [id="${href.slice(1)}"]`)).toHaveCount(1);
      }
    }
  });
});
