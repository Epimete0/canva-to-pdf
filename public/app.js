/**
 * Canva to PDF — Frontend Application
 */

// DOM Elements
const canvaUrlInput = document.getElementById('canvaUrl');
const pasteBtn = document.getElementById('pasteBtn');
const captureBtn = document.getElementById('captureBtn');
const qualityToggle = document.getElementById('qualityToggle');
const urlError = document.getElementById('urlError');

const inputSection = document.getElementById('inputSection');
const progressSection = document.getElementById('progressSection');
const completeSection = document.getElementById('completeSection');
const errorSection = document.getElementById('errorSection');

const progressStatus = document.getElementById('progressStatus');
const slideCounter = document.getElementById('slideCounter');
const progressBar = document.getElementById('progressBar');
const progressPercent = document.getElementById('progressPercent');
const progressMessage = document.getElementById('progressMessage');

const statSlides = document.getElementById('statSlides');
const statSize = document.getElementById('statSize');
const downloadBtn = document.getElementById('downloadBtn');
const newBtn = document.getElementById('newBtn');
const retryBtn = document.getElementById('retryBtn');
const errorMessage = document.getElementById('errorMessage');

// State
let currentJobId = null;
let selectedQuality = 'high';
let ws = null;

// ================================
// Particles Background
// ================================

function createParticles() {
  const container = document.getElementById('bgParticles');
  const colors = ['rgba(124,58,237,0.3)', 'rgba(6,182,212,0.3)', 'rgba(16,185,129,0.2)'];
  
  for (let i = 0; i < 15; i++) {
    const particle = document.createElement('div');
    particle.className = 'particle';
    const size = Math.random() * 4 + 2;
    particle.style.cssText = `
      width: ${size}px; height: ${size}px;
      left: ${Math.random() * 100}%;
      background: ${colors[Math.floor(Math.random() * colors.length)]};
      animation-duration: ${Math.random() * 15 + 10}s;
      animation-delay: ${Math.random() * 10}s;
    `;
    container.appendChild(particle);
  }
}

// ================================
// URL Validation
// ================================

function isValidCanvaUrl(url) {
  return url && url.includes('canva.com/design/');
}

function validateUrl() {
  const url = canvaUrlInput.value.trim();
  if (!url) {
    canvaUrlInput.classList.remove('valid', 'invalid');
    captureBtn.disabled = true;
    urlError.textContent = '';
    return false;
  }
  if (isValidCanvaUrl(url)) {
    canvaUrlInput.classList.remove('invalid');
    canvaUrlInput.classList.add('valid');
    captureBtn.disabled = false;
    urlError.textContent = '';
    return true;
  } else {
    canvaUrlInput.classList.remove('valid');
    canvaUrlInput.classList.add('invalid');
    captureBtn.disabled = true;
    urlError.textContent = 'El link debe ser de Canva (canva.com/design/...)';
    return false;
  }
}

// ================================
// WebSocket Connection
// ================================

function connectWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}`);

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.jobId !== currentJobId) return;

    switch (data.type) {
      case 'status':
        handleStatusUpdate(data);
        break;
      case 'progress':
        handleProgressUpdate(data);
        break;
      case 'complete':
        handleComplete(data);
        break;
      case 'error':
        handleError(data);
        break;
    }
  };

  ws.onclose = () => {
    // Reconnect after 3 seconds
    setTimeout(connectWebSocket, 3000);
  };

  ws.onerror = () => {
    console.log('WebSocket error, will reconnect...');
  };
}

// ================================
// Section Visibility
// ================================

function showSection(section) {
  inputSection.classList.add('hidden');
  progressSection.classList.add('hidden');
  completeSection.classList.add('hidden');
  errorSection.classList.add('hidden');
  section.classList.remove('hidden');
  section.classList.add('fade-in');
}

// ================================
// Event Handlers
// ================================

function handleStatusUpdate(data) {
  progressMessage.textContent = data.message;
  if (data.status === 'building') {
    const dot = progressStatus.querySelector('.status-dot');
    dot.className = 'status-dot building';
    progressStatus.querySelector('span').textContent = 'Generando PDF...';
    // Set progress to 100% during building phase
    const fill = progressBar.querySelector('.progress-fill');
    fill.style.width = '100%';
    progressPercent.textContent = '100%';
  }
}

function handleProgressUpdate(data) {
  const { currentSlide, totalSlides, message } = data;
  
  slideCounter.textContent = `${currentSlide} / ${totalSlides}`;
  progressMessage.textContent = message;

  if (totalSlides && totalSlides !== '?') {
    const percent = Math.round((currentSlide / totalSlides) * 95); // Reserve 5% for PDF building
    const fill = progressBar.querySelector('.progress-fill');
    fill.style.width = `${percent}%`;
    progressPercent.textContent = `${percent}%`;
  }
}

function handleComplete(data) {
  currentJobId = data.jobId || currentJobId;
  
  showSection(completeSection);
  
  statSlides.textContent = data.totalSlides;
  statSize.textContent = formatBytes(data.pdfSize);
}

function handleError(data) {
  showSection(errorSection);
  errorMessage.textContent = data.message;
}

// ================================
// Capture Flow
// ================================

async function startCapture() {
  const url = canvaUrlInput.value.trim();
  if (!isValidCanvaUrl(url)) return;

  // Show progress section
  showSection(progressSection);
  
  // Reset progress
  const fill = progressBar.querySelector('.progress-fill');
  fill.style.width = '0%';
  progressPercent.textContent = '0%';
  slideCounter.textContent = '0 / ?';
  progressMessage.textContent = 'Lanzando navegador...';
  const dot = progressStatus.querySelector('.status-dot');
  dot.className = 'status-dot capturing';
  progressStatus.querySelector('span').textContent = 'Capturando slides...';

  try {
    const response = await fetch('/api/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, quality: selectedQuality }),
    });

    const result = await response.json();
    
    if (!response.ok) {
      handleError({ message: result.error || 'Error al iniciar la captura' });
      return;
    }

    currentJobId = result.jobId;

    // If WebSocket is not connected, fall back to polling
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      startPolling(result.jobId);
    }
  } catch (err) {
    handleError({ message: 'No se pudo conectar al servidor. ¿Está ejecutándose?' });
  }
}

function startPolling(jobId) {
  const poll = setInterval(async () => {
    try {
      const res = await fetch(`/api/status/${jobId}`);
      const data = await res.json();

      if (data.status === 'capturing') {
        handleProgressUpdate({
          currentSlide: data.currentSlide,
          totalSlides: data.totalSlides || '?',
          message: `Capturando slide ${data.currentSlide}/${data.totalSlides || '?'}`,
        });
      } else if (data.status === 'complete') {
        clearInterval(poll);
        handleComplete({
          totalSlides: data.totalSlides,
          pdfSize: data.pdfSize,
        });
      } else if (data.status === 'error') {
        clearInterval(poll);
        handleError({ message: data.error });
      }
    } catch (e) {
      // Keep polling
    }
  }, 2000);
}

function resetToInput() {
  showSection(inputSection);
  canvaUrlInput.value = '';
  canvaUrlInput.classList.remove('valid', 'invalid');
  captureBtn.disabled = true;
  currentJobId = null;
}

function downloadPdf() {
  if (currentJobId) {
    window.location.href = `/api/download/${currentJobId}`;
  }
}

// ================================
// Utility
// ================================

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

// ================================
// Event Listeners
// ================================

canvaUrlInput.addEventListener('input', validateUrl);
canvaUrlInput.addEventListener('paste', () => setTimeout(validateUrl, 50));

pasteBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    canvaUrlInput.value = text;
    validateUrl();
  } catch (e) {
    // Clipboard API may not be available
    canvaUrlInput.focus();
  }
});

captureBtn.addEventListener('click', startCapture);

// Quality toggle
qualityToggle.querySelectorAll('.toggle-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    qualityToggle.querySelectorAll('.toggle-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedQuality = btn.dataset.value;
  });
});

downloadBtn.addEventListener('click', downloadPdf);
newBtn.addEventListener('click', resetToInput);
retryBtn.addEventListener('click', () => {
  showSection(inputSection);
});

// Allow Enter key to start capture
canvaUrlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !captureBtn.disabled) {
    startCapture();
  }
});

// ================================
// Initialize
// ================================

createParticles();
connectWebSocket();
