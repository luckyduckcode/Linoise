# Linoise - Premium Decentralized Music Manager

Linoise is a next-generation music player for the Linux desktop, built with a focus on ownership, high-fidelity audio, and decentralized storage.

## Core Pillars
- **Ownership First**: No subscriptions. You own your music files and the data associated with them.
- **Decentralized**: Leveraging Iroh (IPFS) for storage and sync between your devices.
- **Performant**: Built with Rust (Tauri) and optimized for low-resource environments like the Steam Deck.
- **Premium Customization**: Skinable UI inspired by classic media players, powered by modern React and WebGL.

## Tech Stack
- **Frontend**: React, TypeScript, Vite, Tailwind CSS, Framer Motion, PixiJS.
- **Backend**: Rust, Tauri.
- **Audio Engine**: Rodio, PipeWire, realfft.
- **Storage**: Iroh (P2P / Content-addressed).
- **Security**: AES-GCM (Hardware-accelerated encryption).
- **Linux Integration**: MPRIS, Flatpak.

## Development Setup

### Prerequisites
- [Rust](https://www.rust-lang.org/tools/install)
- [Node.js](https://nodejs.org/) (npm or yarn)
- [Tauri CLI](https://tauri.app/v1/guides/getting-started/prerequisites)

### Running the App
1. Install dependencies: `npm install`
2. Run in development mode: `npm run tauri dev`
3. Build for production: `npm run tauri build`

### Building for Distribution (Flatpak)
Check your distribution's package manager for `flatpak-builder` and `flatpak`.
```bash
# Install Flatpak dependencies
flatpak install flathub org.freedesktop.Platform//23.08 org.freedesktop.Sdk//23.08
flatpak install flathub org.freedesktop.Sdk.Extension.rust-stable//23.08
flatpak install flathub org.freedesktop.Sdk.Extension.node20//23.08

# Build the flatpak
flatpak-builder --user --install --force-clean build-dir com.linoise.Linoise.yaml

# Run the flatpak
flatpak run com.linoise.Linoise
```

## Security & P2P Design
Linoise uses **Iroh** for content-addressed storage. Track sharing is end-to-end encrypted using hardware-accelerated **AES-GCM**.
The **Settlement Engine** allows direct payments between users and curators using **XPUB-based derivation**, ensuring no private keys are ever stored on-device.
Malicious file protection is enforced at the binary level using magic-byte headers and dry-run decoding for every upload.
