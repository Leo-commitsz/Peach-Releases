# Publicación de Peach — checklist obligatorio

Este documento existe porque la landing se quedó mostrando **1.1.4** mientras el feed ya publicaba **1.1.5**. La regla es simple: **una publicación no termina hasta que la portada, el feed, el APK y el backend dicen lo mismo en el dominio global**.

## Fuente de verdad

- Dominio global de la landing: `https://innertify.cloud/`
- Feed de actualizaciones: `https://innertify.cloud/latest.json`
- Descarga pública: `https://innertify.cloud/Peach.apk`
- Descubrimiento de backend: `https://innertify.cloud/backend.json`

`latest.json` manda para `versionCode`, `versionName`, tamaño, SHA-256, fecha y notas. `script.js` hidrata la portada con esos datos. Aun así, los textos estáticos de `index.html` deben actualizarse también como respaldo.

## Qué actualizar en cada release

1. **APK**
   - Compilar y firmar la nueva versión.
   - Copiar el APK a `Peach-pages/Peach.apk`.
   - Subirlo también a Aether Hosts en `/peach-site/Peach.apk` (recomendado usar la descarga en servidor de Aether; no depender de subida lenta desde la máquina local si falla).
   - Verificar tamaño exacto en ambos lados.

2. **`latest.json`**
   - `versionCode`, `versionName`, `size`, `sha256`, `publishedAt` y `notes`.
   - `apkUrl` y `downloadUrl` deben apuntar a `https://innertify.cloud/Peach.apk`.

3. **`index.html` (respaldo sin JavaScript)**
   - Actualizar todas las apariciones visibles de la versión:
     - “Novedades X.Y.Z”
     - `Versión`
     - `Peach X.Y.Z`
     - fecha, `versionCode`, tamaño y `vX.Y.Z` del pie de descarga
   - Subir el query de caché de `script.js` y `styles.css` (`?v=N`).
   - **No** poner un puerto fijo del backend aquí; la página debe leer `backend.json`.

4. **`backend.json`**
   - Si cambia el puerto/host del servidor, actualizar `apiBase` y `apiBases` aquí.
   - La app Peach 1.1.5+ lo lee para no quedar clavada a un puerto concreto.
   - Subir `backend.json` también a la copia de Aether Hosts (`/peach-site/backend.json`).

5. **Aether Hosts**
   - Subir `index.html`, `script.js`, `latest.json`, `backend.json` y `Peach.apk` a `/peach-site/`.
   - Si se tocó `start.py`, reiniciar el servidor desde el panel.
   - Comprobar `/healthz`, `/api/canvas`, `/api/spotify/search`, `/api/peach/downloads` y `/api/peach/artists`.

6. **Repositorios**
   - App: `Leo-commitsz/Peach` → rama `master`
   - Landing/APK/feed: `Leo-commitsz/Peach-Releases` → rama `main`
   - Hacer push antes de dar la publicación por terminada.

## Verificación obligatoria después del push

Esperar a que GitHub Pages termine el deploy y comprobar el dominio global (no una IP, no un puerto concreto):

```bash
curl -fsS https://innertify.cloud/latest.json | jq '{versionCode,versionName,size,sha256}'

# La portada debe mostrar exactamente la misma versión:
curl -fsS "https://innertify.cloud/?ts=$(date +%s)" | \
  rg -o 'Novedades [^<]*|Peach [0-9]+\.[0-9]+\.[0-9]+|versionCode [0-9]+|v[0-9]+\.[0-9]+\.[0-9]+'

curl -fsS https://innertify.cloud/backend.json | jq .
curl -fsSI https://innertify.cloud/Peach.apk | grep -i -E 'HTTP/|content-length'
curl -fsS https://api.innertify.cloud:25506/healthz
curl -fsS https://api.innertify.cloud:25506/api/peach/downloads
```

La fecha, el tamaño y el `versionCode` de portada deben coincidir con `latest.json`; el `content-length` de `Peach.apk` debe ser el mismo en GitHub Pages y en Aether Hosts.

## Reglas para que esto no vuelva a pasar

- **Nunca** dar una release por publicada solo porque `latest.json` cambió: la portada visible y el APK también deben estar actualizados y verificados.
- **Nunca** dejar la versión escrita solo en texto estático sin actualizar el fallback de `index.html`, aunque `script.js` la hidrate.
- **Nunca** hardcodear en la landing un puerto como `:25506`; usar `backend.json` en `https://innertify.cloud/backend.json`.
- **Nunca** publicar solo en GitHub Pages o solo en Aether: sincronizar ambos.
- Si Aether cambia de puerto, actualizar `backend.json` (y el servidor para generar URLs con el `Host` recibido). La app 1.1.5+ se adapta; versiones anteriores necesitan actualización.
- Revisar siempre la página real en `https://innertify.cloud/` con `?ts=` para evitar caché del navegador/CDN.
