export interface UbuntuFreeTool {
  id: string;
  binaryKey?: string;
  name: string;
  category: "AI & Dev" | "Video & Audio" | "Files & Text" | "System & Containers" | "Networking & Web" | "Image & OCR" | "Research & Learning";
  sourceSection: string;
  license: string;
  summary: string;
  ubuntuInstall: string;
  officialUrl: string;
  deployType: "CLI" | "Self-Hosted Service" | "Docker / Compose" | "Desktop / Server";
}

// Strictly curated, 100% free & no-payment open-source tools verified from the user's directory lists for Ubuntu Server.
export const UBUNTU_FREE_TOOLS: UbuntuFreeTool[] = [
  {
    id: "ollama",
    binaryKey: "ollama",
    name: "Ollama",
    category: "AI & Dev",
    sourceSection: "AI / Self-Hosted",
    license: "MIT (Free / Open Source)",
    summary: "Run open-source LLMs (Llama, Qwen, DeepSeek, Mistral) locally on Ubuntu CPU/GPU with an OpenAI-compatible API.",
    ubuntuInstall: "curl -fsSL https://ollama.com/install.sh | sh",
    officialUrl: "https://github.com/ollama/ollama",
    deployType: "Self-Hosted Service"
  },
  {
    id: "vllm",
    name: "vLLM",
    category: "AI & Dev",
    sourceSection: "AI / Inference",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "High-throughput OpenAI-compatible LLM inference and serving engine for Ubuntu GPU servers.",
    ubuntuInstall: "pip install vllm",
    officialUrl: "https://github.com/vllm-project/vllm",
    deployType: "Self-Hosted Service"
  },
  {
    id: "unsloth",
    name: "Unsloth",
    category: "AI & Dev",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Fast local LLM fine-tuning and training framework with low VRAM overhead on Linux/Ubuntu GPUs.",
    ubuntuInstall: "pip install unsloth",
    officialUrl: "https://github.com/unslothai/unsloth",
    deployType: "CLI"
  },
  {
    id: "opencode",
    name: "OpenCode",
    category: "AI & Dev",
    sourceSection: "Developer Tools",
    license: "MIT (Free / Open Source)",
    summary: "Open-source terminal AI coding agent that connects to local Ollama/vLLM or cloud APIs.",
    ubuntuInstall: "curl -fsSL https://opencode.ai/install | bash",
    officialUrl: "https://github.com/anomalyco/opencode",
    deployType: "CLI"
  },
  {
    id: "cline",
    name: "Cline",
    category: "AI & Dev",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Autonomous open-source coding agent supporting OpenRouter, OpenAI-compatible, and local Ollama endpoints.",
    ubuntuInstall: "code --install-extension saoudrizwan.claude-dev",
    officialUrl: "https://github.com/cline/cline",
    deployType: "Desktop / Server"
  },
  {
    id: "ffmpeg",
    binaryKey: "ffmpeg",
    name: "FFmpeg",
    category: "Video & Audio",
    sourceSection: "Video Tools / Music",
    license: "LGPL / GPL (Free / Open Source)",
    summary: "Industry-standard Ubuntu CLI for video/audio transcoding, trimming, merging, and streaming.",
    ubuntuInstall: "sudo apt update && sudo apt install -y ffmpeg",
    officialUrl: "https://github.com/FFmpeg/FFmpeg",
    deployType: "CLI"
  },
  {
    id: "yt-dlp",
    binaryKey: "yt-dlp",
    name: "yt-dlp",
    category: "Video & Audio",
    sourceSection: "Social Media Tools / Video",
    license: "Unlicense (Free / Open Source)",
    summary: "Feature-rich command-line media & audio downloader supporting 1000+ public sites.",
    ubuntuInstall: "sudo apt update && sudo apt install -y yt-dlp",
    officialUrl: "https://github.com/yt-dlp/yt-dlp",
    deployType: "CLI"
  },
  {
    id: "handbrake",
    binaryKey: "handbrake",
    name: "HandBrake CLI",
    category: "Video & Audio",
    sourceSection: "Video Tools",
    license: "GPL-2.0 (Free / Open Source)",
    summary: "Open-source multithreaded video transcoder for compressing and converting video on headless Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y handbrake-cli",
    officialUrl: "https://github.com/HandBrake/HandBrake",
    deployType: "CLI"
  },
  {
    id: "jellyfin",
    name: "Jellyfin",
    category: "Video & Audio",
    sourceSection: "Video Tools / Music",
    license: "GPL-2.0 (Free / Open Source)",
    summary: "100% free, no-subscription self-hosted media server for Ubuntu to stream your own video & audio libraries.",
    ubuntuInstall: "curl -fsSL https://repo.jellyfin.org/install-debuntu.sh | sudo bash",
    officialUrl: "https://github.com/jellyfin/jellyfin",
    deployType: "Self-Hosted Service"
  },
  {
    id: "navidrome",
    name: "Navidrome",
    category: "Video & Audio",
    sourceSection: "Music / Podcasts / Radio",
    license: "GPL-3.0 (Free / Open Source)",
    summary: "Lightweight self-hosted music server and Subsonic-compatible streamer runnable via Docker on Ubuntu.",
    ubuntuInstall: "docker run -d --name navidrome -p 4533:4533 deluan/navidrome:latest",
    officialUrl: "https://github.com/navidrome/navidrome",
    deployType: "Docker / Compose"
  },
  {
    id: "metube",
    name: "MeTube",
    category: "Video & Audio",
    sourceSection: "Social Media Tools",
    license: "MIT (Free / Open Source)",
    summary: "Self-hosted web GUI around yt-dlp for downloading media cleanly on your Ubuntu server.",
    ubuntuInstall: "docker run -d -p 8081:8081 -v ~/downloads:/downloads ghcr.io/alexta69/metube",
    officialUrl: "https://github.com/alexta69/metube",
    deployType: "Docker / Compose"
  },
  {
    id: "imagemagick",
    binaryKey: "imagemagick",
    name: "ImageMagick",
    category: "Image & OCR",
    sourceSection: "Image Tools",
    license: "Apache-2.0 Derivative (Free / Open Source)",
    summary: "Powerful headless CLI image resizing, format conversion, compression, and batch processing on Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y imagemagick",
    officialUrl: "https://github.com/ImageMagick/ImageMagick",
    deployType: "CLI"
  },
  {
    id: "tesseract",
    binaryKey: "tesseract",
    name: "Tesseract OCR",
    category: "Image & OCR",
    sourceSection: "Image Tools / Text Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Open-source OCR engine supporting 100+ languages (including English & Bengali) for extracting text from images.",
    ubuntuInstall: "sudo apt update && sudo apt install -y tesseract-ocr tesseract-ocr-ben",
    officialUrl: "https://github.com/tesseract-ocr/tesseract",
    deployType: "CLI"
  },
  {
    id: "immich",
    name: "Immich",
    category: "Image & OCR",
    sourceSection: "Image Tools",
    license: "AGPL-3.0 (Free / Open Source)",
    summary: "High-performance self-hosted photo and video management solution running on Ubuntu Docker Compose.",
    ubuntuInstall: "wget -O docker-compose.yml https://github.com/immich-app/immich/releases/latest/download/docker-compose.yml",
    officialUrl: "https://github.com/immich-app/immich",
    deployType: "Docker / Compose"
  },
  {
    id: "stirling-pdf",
    name: "Stirling-PDF",
    category: "Files & Text",
    sourceSection: "File Tools / Text Tools",
    license: "GPL-3.0 (Free / Open Source)",
    summary: "Self-hosted Docker web app for merging, splitting, OCR, compressing, and converting PDF files locally.",
    ubuntuInstall: "docker run -d -p 8080:8080 docker.stirlingpdf.com/stirlingtools/stirling-pdf:latest",
    officialUrl: "https://github.com/Stirling-Tools/Stirling-PDF",
    deployType: "Docker / Compose"
  },
  {
    id: "pandoc",
    binaryKey: "pandoc",
    name: "Pandoc",
    category: "Files & Text",
    sourceSection: "Text Tools",
    license: "GPL-2.0 (Free / Open Source)",
    summary: "Universal document converter between Markdown, DOCX, HTML, LaTeX, EPUB, and PDF on Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y pandoc",
    officialUrl: "https://github.com/jgm/pandoc",
    deployType: "CLI"
  },
  {
    id: "rclone",
    binaryKey: "rclone",
    name: "rclone",
    category: "Files & Text",
    sourceSection: "File Tools",
    license: "MIT (Free / Open Source)",
    summary: "Sync and mount S3, Google Drive, SFTP, and 70+ cloud/remote storage backends from Ubuntu CLI.",
    ubuntuInstall: "sudo -v ; curl https://rclone.org/install.sh | sudo bash",
    officialUrl: "https://github.com/rclone/rclone",
    deployType: "CLI"
  },
  {
    id: "syncthing",
    binaryKey: "syncthing",
    name: "Syncthing",
    category: "Files & Text",
    sourceSection: "Linux / macOS / File Tools",
    license: "MPL-2.0 (Free / Open Source)",
    summary: "Continuous peer-to-peer encrypted file synchronization across Ubuntu servers and personal devices.",
    ubuntuInstall: "sudo apt update && sudo apt install -y syncthing",
    officialUrl: "https://github.com/syncthing/syncthing",
    deployType: "Self-Hosted Service"
  },
  {
    id: "keepassxc",
    name: "KeePassXC",
    category: "Files & Text",
    sourceSection: "Internet Tools / System Tools",
    license: "GPL-3.0 (Free / Open Source)",
    summary: "Cross-platform offline encrypted password & API secret vault with CLI (`keepassxc-cli`) support.",
    ubuntuInstall: "sudo apt update && sudo apt install -y keepassxc",
    officialUrl: "https://github.com/keepassxreboot/keepassxc",
    deployType: "Desktop / Server"
  },
  {
    id: "docker",
    binaryKey: "docker",
    name: "Docker / Podman",
    category: "System & Containers",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Container runtime for isolating services, databases, AI endpoints, and self-hosted apps on Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y docker.io docker-compose-v2",
    officialUrl: "https://github.com/containers/podman",
    deployType: "Self-Hosted Service"
  },
  {
    id: "lazydocker",
    binaryKey: "lazydocker",
    name: "LazyDocker",
    category: "System & Containers",
    sourceSection: "Developer Tools",
    license: "MIT (Free / Open Source)",
    summary: "Simple terminal UI for managing Docker containers, logs, and stats right inside SSH on Ubuntu.",
    ubuntuInstall: "curl https://raw.githubusercontent.com/jesseduffield/lazydocker/master/scripts/install_update_linux.sh | bash",
    officialUrl: "https://github.com/jesseduffield/lazydocker",
    deployType: "CLI"
  },
  {
    id: "coolify",
    name: "Coolify",
    category: "System & Containers",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Self-hostable Heroku/Vercel/Netlify alternative for deploying apps and Docker stacks on your Ubuntu VPS.",
    ubuntuInstall: "curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash",
    officialUrl: "https://github.com/coollabsio/coolify",
    deployType: "Self-Hosted Service"
  },
  {
    id: "btop",
    binaryKey: "btop",
    name: "btop / htop",
    category: "System & Containers",
    sourceSection: "Linux / macOS",
    license: "Apache-2.0 / GPL-2.0 (Free / Open Source)",
    summary: "Real-time CPU, RAM, disk, and network resource monitors for Ubuntu terminal sessions.",
    ubuntuInstall: "sudo apt update && sudo apt install -y btop htop",
    officialUrl: "https://github.com/aristocratos/btop",
    deployType: "CLI"
  },
  {
    id: "ripgrep",
    binaryKey: "ripgrep",
    name: "ripgrep (rg)",
    category: "System & Containers",
    sourceSection: "Developer Tools",
    license: "MIT / Unlicense (Free / Open Source)",
    summary: "Ultra-fast recursive regex code and log search tool for large repositories on Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y ripgrep",
    officialUrl: "https://github.com/BurntSushi/ripgrep",
    deployType: "CLI"
  },
  {
    id: "tmux",
    binaryKey: "tmux",
    name: "tmux",
    category: "System & Containers",
    sourceSection: "Linux / macOS",
    license: "ISC (Free / Open Source)",
    summary: "Terminal multiplexer to keep long-running Ubuntu server processes and builds alive across SSH disconnects.",
    ubuntuInstall: "sudo apt update && sudo apt install -y tmux",
    officialUrl: "https://github.com/tmux/tmux",
    deployType: "CLI"
  },
  {
    id: "ncdu",
    binaryKey: "ncdu",
    name: "ncdu & fzf",
    category: "System & Containers",
    sourceSection: "Linux / macOS",
    license: "MIT (Free / Open Source)",
    summary: "Fast terminal disk usage analyzer (ncdu) and fuzzy command/file finder (fzf) for Ubuntu.",
    ubuntuInstall: "sudo apt update && sudo apt install -y ncdu fzf",
    officialUrl: "https://github.com/junegunn/fzf",
    deployType: "CLI"
  },
  {
    id: "caddy",
    binaryKey: "caddy",
    name: "Caddy",
    category: "Networking & Web",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Modern web server and reverse proxy for Ubuntu with automatic Let's Encrypt HTTPS certificates.",
    ubuntuInstall: "sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl && sudo apt install -y caddy",
    officialUrl: "https://github.com/caddyserver/caddy",
    deployType: "Self-Hosted Service"
  },
  {
    id: "nginx",
    binaryKey: "nginx",
    name: "Nginx",
    category: "Networking & Web",
    sourceSection: "Developer Tools",
    license: "BSD-2-Clause (Free / Open Source)",
    summary: "High-performance reverse proxy, static server, and load balancer for production Ubuntu deployments.",
    ubuntuInstall: "sudo apt update && sudo apt install -y nginx",
    officialUrl: "https://github.com/nginx/nginx",
    deployType: "Self-Hosted Service"
  },
  {
    id: "cloudflared",
    binaryKey: "cloudflared",
    name: "Cloudflared",
    category: "Networking & Web",
    sourceSection: "Developer Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Expose local Ubuntu Alo AI or Ollama/vLLM ports safely over HTTPS without opening firewall ports.",
    ubuntuInstall: "curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb && sudo dpkg -i cloudflared.deb",
    officialUrl: "https://github.com/cloudflare/cloudflared",
    deployType: "CLI"
  },
  {
    id: "searxng",
    name: "SearXNG",
    category: "Networking & Web",
    sourceSection: "Linux / macOS / Internet Tools",
    license: "AGPL-3.0 (Free / Open Source)",
    summary: "Privacy-respecting self-hosted metasearch engine (great as a free RAG/search backend on Ubuntu).",
    ubuntuInstall: "docker run -d -p 8888:8080 searxng/searxng:latest",
    officialUrl: "https://github.com/searxng/searxng",
    deployType: "Docker / Compose"
  },
  {
    id: "freshrss",
    name: "FreshRSS",
    category: "Networking & Web",
    sourceSection: "Internet Tools",
    license: "AGPL-3.0 (Free / Open Source)",
    summary: "Fast self-hosted RSS/Atom feed aggregator for tracking releases, blogs, and research feeds.",
    ubuntuInstall: "docker run -d -p 8082:80 freshrss/freshrss:latest",
    officialUrl: "https://github.com/FreshRSS/FreshRSS",
    deployType: "Docker / Compose"
  },
  {
    id: "grobid",
    name: "GROBID",
    category: "Research & Learning",
    sourceSection: "Educational / Research Tools",
    license: "Apache-2.0 (Free / Open Source)",
    summary: "Machine-learning service for extracting structured metadata and text from academic PDFs on Ubuntu.",
    ubuntuInstall: "docker run -d --rm --init -p 8070:8070 lfoppiano/grobid:0.8.1",
    officialUrl: "https://github.com/grobidOrg/grobid",
    deployType: "Docker / Compose"
  },
  {
    id: "openrefine",
    name: "OpenRefine",
    category: "Research & Learning",
    sourceSection: "Educational / Research Tools",
    license: "BSD-3-Clause (Free / Open Source)",
    summary: "Open-source data cleaning and transformation workbench for messy CSV/JSON datasets.",
    ubuntuInstall: "wget https://github.com/OpenRefine/OpenRefine/releases/latest",
    officialUrl: "https://github.com/OpenRefine/OpenRefine",
    deployType: "Self-Hosted Service"
  },
  {
    id: "zotero",
    name: "Zotero",
    category: "Research & Learning",
    sourceSection: "Educational / Research Tools",
    license: "AGPL-3.0 (Free / Open Source)",
    summary: "Free, open-source research paper collector, citation manager, and PDF organizer.",
    ubuntuInstall: "sudo snap install zotero-snap",
    officialUrl: "https://github.com/zotero/zotero",
    deployType: "Desktop / Server"
  },
  {
    id: "anki",
    name: "Anki",
    category: "Research & Learning",
    sourceSection: "Educational / Flashcards",
    license: "AGPL-3.0 (Free / Open Source)",
    summary: "Open-source spaced-repetition flashcard study tool (with self-hostable sync server support).",
    ubuntuInstall: "sudo apt update && sudo apt install -y anki",
    officialUrl: "https://github.com/ankitects/anki",
    deployType: "Desktop / Server"
  }
];
