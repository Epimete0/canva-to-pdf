const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { captureAllSlides } = require('./capturer');
const { buildPdf } = require('./pdfBuilder');

const PORT = process.env.PORT || 4000;
const OUTPUT_DIR = path.join(__dirname, 'output');

// Ensure output directory exists
if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

const app = express();
const server = http.createServer(app);

// WebSocket server for real-time progress
const wss = new WebSocketServer({ server });

// Track active jobs
const jobs = new Map();

// Middleware
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Broadcast progress to all connected WebSocket clients for a specific job
function broadcastProgress(jobId, data) {
  wss.clients.forEach(client => {
    if (client.readyState === 1) { // OPEN
      client.send(JSON.stringify({ jobId, ...data }));
    }
  });
}

/**
 * POST /api/capture
 * Start a new capture job
 * Body: { url: string, quality?: "high" | "standard" }
 */
app.post('/api/capture', async (req, res) => {
  const { url, quality = 'high' } = req.body;

  // Validate URL
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'URL is required' });
  }

  if (!url.includes('canva.com')) {
    return res.status(400).json({ error: 'URL must be a Canva link' });
  }

  // Create job
  const jobId = uuidv4();
  const job = {
    id: jobId,
    url,
    quality,
    status: 'capturing',
    currentSlide: 0,
    totalSlides: null,
    startedAt: new Date().toISOString(),
    completedAt: null,
    pdfPath: null,
    error: null,
    thumbnails: [],
  };
  
  jobs.set(jobId, job);

  // Respond immediately with job ID
  res.json({ jobId, status: 'capturing' });

  // Start capture in background
  try {
    broadcastProgress(jobId, { 
      type: 'status', 
      status: 'capturing',
      message: 'Launching browser...' 
    });

    const pngBuffers = await captureAllSlides(url, (current, total, pngBuffer) => {
      job.currentSlide = current;
      job.totalSlides = total;
      
      // Create thumbnail (base64) for preview
      const thumbnail = `data:image/png;base64,${pngBuffer.toString('base64').substring(0, 5000)}...`;
      
      broadcastProgress(jobId, {
        type: 'progress',
        currentSlide: current,
        totalSlides: total,
        message: `Capturing slide ${current}/${total}`,
      });
    });

    // Build PDF
    broadcastProgress(jobId, {
      type: 'status',
      status: 'building',
      message: 'Building PDF...',
    });

    const pdfBuffer = await buildPdf(pngBuffers, {
      title: `Canva Presentation - ${new Date().toLocaleDateString()}`,
      quality,
    });

    // Save PDF
    const pdfFilename = `canva_${jobId.substring(0, 8)}.pdf`;
    const pdfPath = path.join(OUTPUT_DIR, pdfFilename);
    fs.writeFileSync(pdfPath, pdfBuffer);

    // Update job
    job.status = 'complete';
    job.completedAt = new Date().toISOString();
    job.pdfPath = pdfPath;
    job.pdfFilename = pdfFilename;
    job.pdfSize = pdfBuffer.length;
    job.totalSlides = pngBuffers.length;

    broadcastProgress(jobId, {
      type: 'complete',
      status: 'complete',
      totalSlides: pngBuffers.length,
      pdfSize: pdfBuffer.length,
      pdfFilename,
      message: `PDF ready! ${pngBuffers.length} slides captured.`,
    });

    console.log(`[Server] Job ${jobId} complete: ${pngBuffers.length} slides, ${(pdfBuffer.length / 1024 / 1024).toFixed(2)} MB`);

  } catch (error) {
    job.status = 'error';
    job.error = error.message;

    broadcastProgress(jobId, {
      type: 'error',
      status: 'error',
      message: `Error: ${error.message}`,
    });

    console.error(`[Server] Job ${jobId} error:`, error.message);
  }
});

/**
 * GET /api/status/:jobId
 * Get the current status of a capture job
 */
app.get('/api/status/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }
  res.json({
    id: job.id,
    status: job.status,
    currentSlide: job.currentSlide,
    totalSlides: job.totalSlides,
    error: job.error,
    pdfFilename: job.pdfFilename,
    pdfSize: job.pdfSize,
  });
});

/**
 * GET /api/download/:jobId
 * Download the generated PDF
 */
app.get('/api/download/:jobId', (req, res) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }
  if (job.status !== 'complete') {
    return res.status(400).json({ error: 'PDF not ready yet' });
  }
  if (!fs.existsSync(job.pdfPath)) {
    return res.status(404).json({ error: 'PDF file not found' });
  }

  res.download(job.pdfPath, `canva-presentation.pdf`);
});

// Cleanup old jobs every 30 minutes
setInterval(() => {
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  for (const [id, job] of jobs) {
    if (job.completedAt && job.completedAt < thirtyMinAgo) {
      // Delete PDF file
      if (job.pdfPath && fs.existsSync(job.pdfPath)) {
        fs.unlinkSync(job.pdfPath);
      }
      jobs.delete(id);
    }
  }
}, 30 * 60 * 1000);

// Start server
server.listen(PORT, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════╗');
  console.log('  ║       🎨 Canva to PDF Converter          ║');
  console.log('  ║                                          ║');
  console.log(`  ║   Running at: http://localhost:${PORT}      ║`);
  console.log('  ║                                          ║');
  console.log('  ║   Paste a Canva link and convert to PDF  ║');
  console.log('  ╚══════════════════════════════════════════╝');
  console.log('');
});
