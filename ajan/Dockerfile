# Kış Kalkanı — AJAN servisi kapsayıcısı (bağımlılık yok, sadece Node)
# Derleme bağlamı depo KÖKÜDÜR (ajan, frontend/js/ajan'daki ortak saf modülleri içe aktarır):
#   docker build -f ajan/Dockerfile -t kis-kalkani-ajan .
FROM node:24-alpine
WORKDIR /app
# "type": "module" için (ES modülleri)
COPY package.json ./
# Ortak saf modüller: soru çözümleyici ve gerekçe/sayı denetimi (tarayıcıyla aynı dosyalar)
COPY frontend/js/ajan ./frontend/js/ajan
COPY ajan/*.js ./ajan/
ENV PORT=3100 \
    CEKIRDEK_URL=http://cekirdek:3000 \
    AJAN_VERI=/veri
RUN mkdir -p /veri && chown node:node /veri
USER node
EXPOSE 3100
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "ajan/server.js"]
