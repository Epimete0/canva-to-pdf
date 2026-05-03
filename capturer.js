const puppeteer = require('puppeteer');

/**
 * Canva Presentation Capturer
 * Uses Puppeteer to navigate through Canva slides and capture screenshots
 */

const VIEWPORT = { width: 1920, height: 1080 };
const SLIDE_WAIT_MS = 3500; // Wait for slide transition + render (generous to avoid blank captures)
const INITIAL_LOAD_MS = 6000; // Wait for initial page load

/**
 * Launch a headless Chrome browser configured for Canva capture
 */
async function launchBrowser() {
  const browser = await puppeteer.launch({
    headless: 'new',
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-accelerated-2d-canvas',
      '--disable-gpu',
      '--window-size=1920,1080',
    ],
    defaultViewport: VIEWPORT,
  });
  return browser;
}

/**
 * Detect the total number of slides in the presentation
 * Looks for the page counter element (e.g., "1 / 40")
 */
async function detectSlideCount(page) {
  // Try multiple strategies to find slide count
  const strategies = [
    // Strategy 1: Look for text pattern "X / Y" or "X of Y"
    async () => {
      const text = await page.evaluate(() => {
        const body = document.body.innerText;
        // Match patterns like "1 / 40", "1/40", "1 of 40"
        const match = body.match(/\d+\s*[\/of]+\s*(\d+)/i);
        return match ? parseInt(match[1]) : null;
      });
      return text;
    },
    // Strategy 2: Look for navigation dots/indicators
    async () => {
      const count = await page.evaluate(() => {
        // Look for page indicators or thumbnails
        const indicators = document.querySelectorAll('[class*="page"] [class*="indicator"], [class*="thumb"], [class*="slide"]');
        return indicators.length > 1 ? indicators.length : null;
      });
      return count;
    },
    // Strategy 3: Navigate to the end and count
    async () => {
      // Press End key to go to last slide
      await page.keyboard.press('End');
      await new Promise(r => setTimeout(r, 1500));
      
      // Check URL hash for slide number
      const url = await page.url();
      const hashMatch = url.match(/#(\d+)/);
      if (hashMatch) {
        const count = parseInt(hashMatch[1]);
        // Go back to first slide
        await page.keyboard.press('Home');
        await new Promise(r => setTimeout(r, 1500));
        return count;
      }
      return null;
    }
  ];

  for (const strategy of strategies) {
    try {
      const count = await strategy();
      if (count && count > 0) {
        console.log(`[Capturer] Detected ${count} slides`);
        return count;
      }
    } catch (e) {
      // Try next strategy
    }
  }

  // Fallback: assume a reasonable number and detect end during capture
  console.log('[Capturer] Could not detect slide count, will detect end dynamically');
  return null;
}

/**
 * Hide Canva UI overlays (toolbars, buttons, watermarks)
 * so only the slide content is visible
 */
async function hideOverlays(page) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'canva-pdf-hider';
    style.textContent = `
      /* Hide top toolbar/header */
      header,
      [class*="toolbar"],
      [class*="Toolbar"],
      [class*="header"],
      [class*="Header"],
      [class*="TopBar"],
      [class*="topbar"],
      nav {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      
      /* Hide bottom controls */
      [class*="footer"],
      [class*="Footer"],
      [class*="BottomBar"],
      [class*="bottombar"],
      [class*="page-controls"],
      [class*="PageControls"],
      [class*="slideControls"] {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      
      /* Hide share/download buttons */
      [class*="share"],
      [class*="Share"],
      [class*="download"],
      [class*="Download"],
      [class*="cta"],
      [class*="CTA"] {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      
      /* Hide watermarks */
      [class*="watermark"],
      [class*="Watermark"],
      [class*="badge"],
      [class*="Badge"] {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      
      /* Hide navigation arrows */
      [class*="arrow"],
      [class*="Arrow"],
      [class*="nav-button"],
      [class*="NavButton"],
      [aria-label*="Previous"],
      [aria-label*="Next"],
      [aria-label*="previous"],
      [aria-label*="next"] {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      
      /* Hide cursor */
      * { cursor: none !important; }
    `;
    document.head.appendChild(style);
  });
}

/**
 * Cached slide dimensions — calibrated on first slide, reused for all subsequent
 */
let cachedSlideClip = null;

/**
 * Detect the slide bounding box on the page.
 * The slide in Canva's viewer is a centered element that is:
 * - Between 60% and 95% of the viewport width
 * - Horizontally centered
 * - Has a box-shadow (the slide casts a shadow on the dark background)
 */
async function detectSlideBox(page) {
  return await page.evaluate((vw, vh) => {
    // Find the best slide candidate:
    // The actual slide area is a centered div with a box-shadow, 
    // sized between ~60-95% of the viewport
    const minW = vw * 0.55;
    const maxW = vw * 0.96;
    const minH = vh * 0.55;
    const maxH = vh * 0.96;

    const candidates = [];
    const allElements = document.querySelectorAll('div, section, canvas, [role="img"]');

    for (const el of allElements) {
      const rect = el.getBoundingClientRect();
      
      // Must be within the expected size range for a slide
      if (rect.width < minW || rect.width > maxW) continue;
      if (rect.height < minH || rect.height > maxH) continue;
      
      // Must be roughly centered horizontally
      const centerX = rect.left + rect.width / 2;
      if (Math.abs(centerX - vw / 2) > 50) continue;

      // Check for visual indicators of being the slide:
      // box-shadow, background-color, or being a canvas element
      const style = window.getComputedStyle(el);
      const hasShadow = style.boxShadow && style.boxShadow !== 'none';
      const hasBg = style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent';
      const isCanvas = el.tagName === 'CANVAS';
      const isImg = el.getAttribute('role') === 'img';
      const score = (hasShadow ? 100 : 0) + (hasBg ? 10 : 0) + (isCanvas ? 50 : 0) + (isImg ? 50 : 0);
      
      candidates.push({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        score: score,
        area: rect.width * rect.height,
      });
    }

    if (candidates.length === 0) return null;

    // Prefer elements with visual slide indicators (shadow, bg, canvas)
    // Among those, prefer the one closest to the "sweet spot" (75-90% of viewport)
    candidates.sort((a, b) => {
      // First by score (visual indicators)
      if (b.score !== a.score) return b.score - a.score;
      // Then prefer elements around 80% viewport size as ideal slide size
      const idealArea = vw * vh * 0.75;
      return Math.abs(a.area - idealArea) - Math.abs(b.area - idealArea);
    });

    const best = candidates[0];
    return {
      x: Math.round(best.x),
      y: Math.round(best.y),
      width: Math.round(best.width),
      height: Math.round(best.height),
    };
  }, VIEWPORT.width, VIEWPORT.height);
}

/**
 * Capture a slide screenshot
 * On first call, calibrates by detecting the slide area
 * On subsequent calls, reuses the calibrated dimensions
 */
async function captureSlide(page, index) {
  const PADDING = 4; // Small padding to ensure nothing is clipped

  let slideBox;

  if (cachedSlideClip) {
    // Reuse cached dimensions for consistency
    slideBox = cachedSlideClip;
  } else {
    // First slide: detect and calibrate
    slideBox = await detectSlideBox(page);
    if (slideBox) {
      cachedSlideClip = slideBox;
      console.log(`[Capturer] Calibrated slide area: ${slideBox.width}x${slideBox.height} at (${slideBox.x}, ${slideBox.y})`);
    }
  }

  let screenshot;

  if (slideBox) {
    // Add small padding, clamped to viewport
    const clipX = Math.max(0, slideBox.x - PADDING);
    const clipY = Math.max(0, slideBox.y - PADDING);
    const clipRight = Math.min(VIEWPORT.width, slideBox.x + slideBox.width + PADDING);
    const clipBottom = Math.min(VIEWPORT.height, slideBox.y + slideBox.height + PADDING);
    const clipWidth = clipRight - clipX;
    const clipHeight = clipBottom - clipY;

    screenshot = await page.screenshot({
      type: 'png',
      clip: { x: clipX, y: clipY, width: clipWidth, height: clipHeight },
    });
    console.log(`[Capturer] Slide ${index}: captured ${clipWidth}x${clipHeight} at (${clipX}, ${clipY})`);
  } else {
    // Fallback: full viewport
    screenshot = await page.screenshot({ type: 'png' });
    console.log(`[Capturer] Slide ${index}: captured full viewport (fallback)`);
  }

  return screenshot;
}

/**
 * Navigate to the next slide using keyboard
 */
async function navigateToNextSlide(page) {
  await page.keyboard.press('ArrowRight');
  await new Promise(r => setTimeout(r, SLIDE_WAIT_MS));
}

/**
 * Main capture function: orchestrates the full capture of all slides
 * @param {string} url - Canva presentation URL
 * @param {Function} onProgress - Callback with (current, total, pngBuffer)
 * @returns {Promise<Buffer[]>} Array of PNG buffers
 */
async function captureAllSlides(url, onProgress = () => {}) {
  let browser;
  
  try {
    console.log('[Capturer] Launching browser...');
    cachedSlideClip = null; // Reset calibration for each new capture session
    browser = await launchBrowser();
    const page = await browser.newPage();

    // Set a realistic user agent
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
    );

    console.log(`[Capturer] Navigating to: ${url}`);
    await page.goto(url, { 
      waitUntil: 'networkidle2',
      timeout: 60000 
    });

    // Wait for content to render
    console.log('[Capturer] Waiting for page to fully render...');
    await new Promise(r => setTimeout(r, INITIAL_LOAD_MS));

    // Close any popups or modals
    await page.evaluate(() => {
      // Close cookie banners, popups, etc.
      const closeButtons = document.querySelectorAll(
        '[aria-label="Close"], [aria-label="Dismiss"], [class*="close"], [class*="Close"], button[class*="dismiss"]'
      );
      closeButtons.forEach(btn => {
        try { btn.click(); } catch (e) {}
      });
    });
    await new Promise(r => setTimeout(r, 1000));

    // Detect total slides
    let totalSlides = await detectSlideCount(page);
    const MAX_SLIDES = 200; // Safety limit
    
    // Make sure we're on slide 1
    // Navigate to first slide by going to URL with #1
    const baseUrl = url.split('#')[0];
    await page.goto(`${baseUrl}#1`, { waitUntil: 'networkidle2', timeout: 30000 });
    await new Promise(r => setTimeout(r, 3000));

    // Hide UI overlays
    await hideOverlays(page);
    await new Promise(r => setTimeout(r, 500));

    const pngBuffers = [];
    let slideIndex = 1;
    let previousUrl = '';

    console.log(`[Capturer] Starting capture (${totalSlides ? totalSlides + ' slides' : 'unknown count'})...`);

    while (slideIndex <= (totalSlides || MAX_SLIDES)) {
      // Capture current slide
      const png = await captureSlide(page, slideIndex);
      pngBuffers.push(png);

      // Report progress
      onProgress(slideIndex, totalSlides || '?', png);
      console.log(`[Capturer] Captured slide ${slideIndex}/${totalSlides || '?'}`);

      // Check if we've reached the last slide
      if (totalSlides && slideIndex >= totalSlides) {
        break;
      }

      // Navigate to next slide
      const currentUrl = page.url();
      await navigateToNextSlide(page);
      const newUrl = page.url();

      // If URL didn't change after navigation, we might be at the last slide
      if (!totalSlides && currentUrl === newUrl && slideIndex > 1) {
        // Double check by trying again
        await navigateToNextSlide(page);
        const finalUrl = page.url();
        if (currentUrl === finalUrl) {
          console.log(`[Capturer] Reached end of presentation at slide ${slideIndex}`);
          break;
        }
      }

      // Re-apply overlay hiding (in case Canva re-renders UI)
      if (slideIndex % 5 === 0) {
        await hideOverlays(page);
      }

      slideIndex++;
    }

    console.log(`[Capturer] Capture complete: ${pngBuffers.length} slides`);
    return pngBuffers;

  } catch (error) {
    console.error('[Capturer] Error:', error.message);
    throw error;
  } finally {
    if (browser) {
      await browser.close();
      console.log('[Capturer] Browser closed');
    }
  }
}

module.exports = {
  captureAllSlides,
  launchBrowser,
  detectSlideCount,
  hideOverlays,
  captureSlide,
  navigateToNextSlide,
};
