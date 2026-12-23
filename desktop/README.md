# Peach Desktop (Port para PC)

Port de escritorio de **Peach** construido con **Electron**, conservando la estética **Liquid Glass** inspirada en Apple Music, el color de acento **Rosa Peach** (`#EFB8C8`), temas claro/oscuro, acento dinámico según la portada y reproducción real desde **YouTube Music**.

> La versión original de **Android** permanece intacta en las carpetas `app/` e `innertube/`.

## Funciones

- **Interfaz Liquid Glass**: barra lateral translúcida, reproductor flotante inferior, fondo dinámico difuminado con la portada actual y modos **Oscuro / Claro**.
- **Para ti y Explorar**: feeds de música desde YouTube Music (`youtubei.js`).
- **Búsqueda completa**: canciones, álbumes, artistas y playlists (`Ctrl + K`).
- **Reproductor completo con letras sincronizadas**: obtiene letras LRC desde [LRCLIB](https://lrclib.net/) y permite saltar a cualquier verso haciendo clic.
- **Cola de reproducción**: panel lateral con reproducción automática de canciones relacionadas.
- **Biblioteca local**: Favoritos, Recientes y Playlists personalizadas guardadas localmente.
- **Ajustes**: color de acento (predeterminado `#EFB8C8`), acento dinámico, intensidad del efecto cristal y temporizador de apagado.
- **Controles de Windows**: ventana sin bordes con barra de título personalizada e integración con teclas multimedia (`MediaSession`).

## Cómo ejecutar

Requiere **Node.js 20+**.

```sh
cd desktop
npm install
npm start
```

Para comprobar sintaxis sin abrir la ventana:

```sh
npm run check
```

## Generar instalador / ejecutable de Windows

```sh
npm run dist:win
```

Los archivos compilados se generan en `desktop/dist/`.

## Atajos de teclado

- `Espacio`: Reproducir / Pausar
- `Ctrl + K`: Buscar
- `←` / `→`: Retroceder / Adelantar 5 segundos
- `L`: Abrir reproductor con letras
- `Q`: Mostrar / Ocultar cola de reproducción
- `M`: Silenciar
- `Esc`: Cerrar vista expandida o modal
