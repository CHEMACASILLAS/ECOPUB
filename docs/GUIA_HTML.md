# Versión HTML (sin servidor) · guía rápida

Archivo único: [`docs/index.html`](index.html). Se abre en Chrome, en computadora o celular, sin instalar nada.

**Dónde abrirlo**
- **Con enlace (recomendado):** en GitHub, *Settings → Pages → Source: Deploy from a branch → Branch `main`, carpeta `/docs`*. En uno o dos minutos queda en `https://<usuario>.github.io/<repositorio>/`. Ese enlace sirve para docentes y estudiantes.
- **Sin internet:** copie `index.html` a cada dispositivo y ábralo en Chrome.

**Docente**
1. Abra la página → **Docente** → **Nueva sesión**. Indique el número de estudiantes y las opciones (T4 manuscrito o BID, T3 con aproximación individual o excluida, escala del cuestionario, preguntas E1–E3).
2. Se genera un código por puesto, con la modalidad e inmueble ya sorteados en grupos equilibrados. Use **Imprimir códigos para recortar**, o **Copiar enlace** si la página está publicada.
3. **Descargue el respaldo de la sesión.** La sesión vive solo en ese navegador.
4. Al final, reciba los resultados: elija los archivos `.json` o pegue los códigos `SORP1:…`. La tabla muestra quién entregó.
5. **Ver informe**, **Proyectar resultados** y **Descargar ZIP (CSV)** funcionan igual que en la versión con servidor.

**Estudiante**
1. Abre la página → **Estudiante** → escribe su código.
2. Juega las 25 rondas a su ritmo. Si cierra la página, al volver con el mismo navegador continúa donde quedó.
3. Responde el cuestionario y entrega sus resultados: **Compartir** (WhatsApp, correo), **Descargar archivo** o **Copiar código**.

**Diferencias con la versión con servidor** (constan en la ficha «Versión del protocolo» y en el informe)
- No hay sincronización: nadie espera al resto entre rondas, y el docente no ve el avance en vivo, solo los resultados entregados.
- **T3** usa el cumplimiento **propio** de las cinco rondas anteriores, no el del grupo. Es un desvío del estudio; puede excluir T3 al crear la sesión.
- Ingresos y auditorías salen de un azar determinista ligado al código. Por eso el docente recalcula y verifica toda la contabilidad a partir de las decisiones, y no se puede alterar el saldo.
- Los textos del aviso están dentro del archivo: alguien que inspeccione el código fuente podría leerlos.
- Si un estudiante borra los datos del navegador o cambia de dispositivo, pierde su avance.
- La calibración es el perfil de aula fijo.
