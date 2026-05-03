const { PDFDocument } = require('pdf-lib');
const sharp = require('sharp');

/**
 * PDF Builder
 * Assembles PNG screenshot buffers into a single PDF document
 */

/**
 * Build a PDF from an array of PNG buffers
 * Each PNG becomes one page in the PDF, maintaining aspect ratio
 * 
 * @param {Buffer[]} pngBuffers - Array of PNG image buffers
 * @param {Object} options - Configuration options
 * @param {string} options.title - PDF title metadata
 * @param {string} options.quality - 'high' or 'standard'
 * @returns {Promise<Buffer>} PDF file buffer
 */
async function buildPdf(pngBuffers, options = {}) {
  const { title = 'Canva Presentation', quality = 'high' } = options;

  console.log(`[PDFBuilder] Building PDF with ${pngBuffers.length} pages (quality: ${quality})...`);

  const pdfDoc = await PDFDocument.create();

  // Set PDF metadata
  pdfDoc.setTitle(title);
  pdfDoc.setCreator('Canva to PDF Converter');
  pdfDoc.setProducer('canva-to-pdf v1.0.0');
  pdfDoc.setCreationDate(new Date());

  for (let i = 0; i < pngBuffers.length; i++) {
    const pngBuffer = pngBuffers[i];

    // Get image dimensions from original PNG
    const metadata = await sharp(pngBuffer).metadata();
    const imgWidth = metadata.width;
    const imgHeight = metadata.height;

    // Convert to JPEG for much smaller PDF size (~80% reduction vs PNG)
    let jpegBuffer;
    if (quality === 'standard') {
      jpegBuffer = await sharp(pngBuffer)
        .resize({ width: 1280, withoutEnlargement: true })
        .jpeg({ quality: 75, mozjpeg: true })
        .toBuffer();
    } else {
      jpegBuffer = await sharp(pngBuffer)
        .jpeg({ quality: 90, mozjpeg: true })
        .toBuffer();
    }

    // Create a page with matching aspect ratio
    // Use standard PDF points (72 per inch)
    const pageWidth = imgWidth * 0.75;
    const pageHeight = imgHeight * 0.75;

    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    // Embed the JPEG image (much smaller than PNG)
    const jpgImage = await pdfDoc.embedJpg(jpegBuffer);

    // Draw the image to fill the entire page
    page.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
    });

    console.log(`[PDFBuilder] Added page ${i + 1}/${pngBuffers.length} (${imgWidth}x${imgHeight}, JPEG: ${(jpegBuffer.length / 1024).toFixed(0)}KB)`);
  }

  // Serialize the PDF
  const pdfBytes = await pdfDoc.save();
  console.log(`[PDFBuilder] PDF built: ${(pdfBytes.length / 1024 / 1024).toFixed(2)} MB`);

  return Buffer.from(pdfBytes);
}

module.exports = { buildPdf };
