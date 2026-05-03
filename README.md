# 🎨 Canva to PDF Converter

Herramienta web local que captura presentaciones de Canva (que no permiten descarga directa) como screenshots de cada slide y los compila en un PDF descargable.

## ✨ Características

- 📋 Pega cualquier link público de Canva
- 📸 Captura automática de todos los slides con Puppeteer (Chrome headless)
- 📊 Progreso en tiempo real via WebSocket
- 📥 Genera PDF optimizado con compresión JPEG
- 🎨 Interfaz moderna con tema oscuro y glassmorphism
- ⚡ Calibración automática de dimensiones del slide

## 🚀 Instalación

```bash
npm install
```

> **Nota:** La primera instalación descarga Chromium (~170MB). Solo ocurre una vez.

## 📖 Uso

```bash
node server.js
```

Abre `http://localhost:3000` en tu navegador, pega el link de Canva y haz click en "Capturar y Convertir a PDF".

## 🛠️ Stack Tecnológico

| Componente | Tecnología |
|---|---|
| Runtime | Node.js |
| Backend | Express.js |
| Captura | Puppeteer |
| PDF | pdf-lib + sharp |
| Frontend | HTML/CSS/JS vanilla |
| Progreso | WebSocket (ws) |

## 📝 Notas

- Funciona con links públicos de Canva (no requiere login)
- Tiempo estimado: ~3-4 segundos por slide
- Los PDFs generados se guardan temporalmente en `/output` y se eliminan después de 30 minutos
