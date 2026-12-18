# Decisiones en Sorprendente

Aplicación web multijugador para replicar en clase el experimento boliviano **«When do tax amnesties work?»** (Canavire-Bacarreza, Eguino, Heller y Román; manuscrito del 29-09-2021, sección 5, figura 3 y apéndices A, B y D).

- **Estudiantes** (celular o computadora): entran con un código o un QR, deciden en privado durante 25 rondas ocultas y responden el cuestionario final.
- **Docente**: acceso privado con contraseña. Crea la sala, comparte el enlace o el QR, cierra la inscripción (el servidor sortea T1–T4), sigue el avance, marca ausencias, proyecta resultados y exporta un ZIP con CSV.
- **Servidor como fuente de verdad**: Node.js ≥ 22.13 con SQLite integrado (`node:sqlite`), sin otra base de datos externa. Única dependencia: `qrcode`.

Guía de una página para el aula: [`docs/GUIA_DOCENTE.md`](docs/GUIA_DOCENTE.md).

**Versión HTML sin servidor:** [`docs/index.html`](docs/index.html) es un archivo único que se abre en Chrome. El docente genera un código por estudiante, cada estudiante juega en su dispositivo y luego entrega sus resultados; el docente los importa y obtiene el mismo informe y el mismo ZIP. Para tener un enlace gratis, active GitHub Pages con la carpeta `/docs`. Instrucciones y diferencias (T3 individual, sin sincronización): [`docs/GUIA_HTML.md`](docs/GUIA_HTML.md). Se regenera con `npm run build:html` y se prueba con `npm run test:e2e-html`.

## Arranque local

```bash
npm install
TEACHER_PASSWORD='una-clave-larga' npm start      # http://localhost:3000
```

| Variable | Uso |
|---|---|
| `TEACHER_PASSWORD` | Contraseña del docente (obligatoria en producción; sin ella se genera una temporal y se imprime en consola). |
| `DATA_DIR` | Carpeta de la base de datos `sorprendente.sqlite` (por defecto `./data`). **Debe ser persistente.** |
| `PORT` | Puerto HTTP (por defecto 3000). |
| `PUBLIC_URL` | URL pública (p. ej. `https://mi-app.onrender.com`). Si se define, se usa para el enlace y el QR; si no, se toma del encabezado `Host`. |

Accesos: `/estudiante` (o el enlace `/s/CÓDIGO`) y `/docente`. La portada `/` muestra los dos botones «Estudiante» y «Docente».

Para que los celulares de la clase entren a una computadora del aula sin publicar en internet, arranque el servidor en esa computadora y comparta `http://IP-DE-LA-COMPUTADORA:3000` dentro de la misma red Wi-Fi (defina `PUBLIC_URL` con esa dirección para que el QR la use).

## Despliegue con persistencia

La base SQLite vive en `DATA_DIR`; en cualquier plataforma ese directorio debe estar en un **disco o volumen persistente**, o se perderán los datos al reiniciar.

- **Docker** (cualquier servidor):
  ```bash
  docker build -t sorprendente .
  docker run -d -p 3000:3000 -e TEACHER_PASSWORD='clave' -e PUBLIC_URL='https://su-dominio' -v sorprendente-datos:/data sorprendente
  ```
- **Render**: suba el repositorio y use `render.yaml` (servicio Docker con disco montado en `/data`). Defina `TEACHER_PASSWORD` en el panel. El enlace real es la URL `https://<servicio>.onrender.com` que muestra Render.
- **Railway / Fly.io**: despliegue el `Dockerfile`, cree un volumen montado en `/data` y defina `TEACHER_PASSWORD` y `PUBLIC_URL`.

Tras publicar, entre a `https://<su-url>/docente`, cree una sala de **prueba** y verifique que el enlace y el QR abren la pantalla de estudiantes. Respaldo: copie `DATA_DIR/sorprendente.sqlite` (o exporte el ZIP de cada sala).

## Pruebas

```bash
npm test            # pruebas de caja de la economía + recorrido HTTP completo de 25 rondas con dos salas
npm run test:e2e    # Chromium: docente + dos navegadores independientes en la misma sala, 25 rondas por la interfaz
```

Lo que se verifica: V = 400 y declaración 300 → impuesto 90, omitido 30, cumplimiento 75 %, y una auditoría posterior cobra 60. Con 750 de deuda elegible se cobran 1500 bajo auditoría, 750 en T2, y en T4 600, 675 y 750 en las rondas 13, 14 y 15 (712,50 en la ronda 14 con la versión BID). Después de pagar o condonar, una nueva auditoría cobra 0. En T3, con 80 % de cumplimiento previo la probabilidad es 20 % (ventana 11–15), y sin datos se usa el respaldo del 5 %. También se prueba que el doble envío y las peticiones simultáneas no duplican pagos ni sorteos, que la asignación queda equilibrada y avisa de grupos vacíos, que cada persona ve solo el aviso de su modalidad, que no hay pistas antes de la ronda 12 ni en la portada, el enlace o el código del estudiante, que las salas están aisladas y que la reconexión funciona. En la exportación se comprueba que las rondas sin respuesta quedan como «ausente», que no se exportan credenciales y que saldos y recaudación concilian con el libro de movimientos.

## Estructura

```
src/server.js   HTTP, rutas docente/estudiante, QR, informe, exportación
src/engine.js   reglas del juego (transacciones; idempotencia; sorteos guardados)
src/config.js   perfil de aula, validación, ficha «Versión del protocolo»
src/texts.js    instrucciones, avisos y recordatorios (solo en el servidor)
src/survey.js   cuestionario (códigos del apéndice A + E1–E3)
src/stats.js    estadísticas; src/panel.js regresión de panel (EF persona y ronda, EE agrupados)
src/report.js, src/charts.js   informe HTML y gráficos SVG
src/solo.js     motor de la versión HTML (códigos, azar determinista, importación)
html/           interfaz y script de construcción de docs/index.html
src/export.js, src/zip.js      ZIP con CSV UTF-8 y diccionario de variables
public/         portada y cliente del estudiante (sin textos de la amnistía)
private/        panel docente (solo se sirve con sesión docente)
```

## Decisiones de implementación (resumen)

Todas figuran en la ficha «Versión del protocolo» (panel → sala → Versión del protocolo; también en `configuracion.json` y `protocolo.csv` del ZIP).

- **Ingresos e inmuebles (perfil de aula)**: las bandas de la tabla 1 se interpretan como valor del inmueble V. V es un entero uniforme dentro de la banda, los tipos son equiprobables, I = 4·V + U con U entero uniforme en [−40, 40] y el saldo inicial es 0. Son supuestos de aula, no los del estudio, y el docente puede reemplazarlos documentando la fuente.
- **Ventana de deuda**: en la ronda r se usan las rondas max(1, r−5) … r−1, tanto para amnistía como para auditoría. Las deudas más antiguas quedan en el historial como «fuera de ventana».
- **Orden de operaciones**: primero se declara y se pulsa «Calcular impuesto». Si hay amnistía, se elige «Regularizar» o «Continuar sin regularizar». Luego «Confirmar pago» y, por último, «¿Fui auditado?». Se regulariza de una vez todo el principal elegible. Montos en centésimas de ECU con redondeo explícito.
- **T3**: p = 1 − media no ponderada de las observaciones válidas de T3 de la misma sala en las 5 rondas cerradas anteriores. Si no hay datos, se usa el 5 % y se registra.
- **T4**: 10 % en la ronda 14 (manuscrito) por defecto; el docente puede elegir la versión BID (5 %) antes de iniciar.
- **Ausencias**: no se fabrican decisiones. La ronda queda «ausente», sin ingreso, deuda ni sorteo, y el saldo se mantiene.
- **Cuestionario**: escala de 7 puntos por defecto; formato de 6 opciones opcional. Nunca se mezclan escalas en un análisis.

Los resultados se calculan exclusivamente con los registros de la sala; la aplicación no precarga cifras del estudio.
