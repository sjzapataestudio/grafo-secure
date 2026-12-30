# Modelo de seguridad

| Riesgo | Cómo se evita |
|---|---|
| Descargas manipuladas, SSRF | El script no tiene código de red |
| Ejecución de código | No usa `eval`, procesos ni módulos externos. No ejecuta ni importa el código analizado |
| Paquete de terceros comprometido | Cero dependencias |
| Inyección de instrucciones | La salida solo incluye nombres, rutas y números de línea. Nunca comentarios, textos ni documentos |
| Grafo alterado dentro de un repositorio | Nunca se lee un grafo guardado: se recalcula en cada consulta |
| Inyección en la terminal | Las rutas y nombres mostrados se limpian: sin comillas, `$()`, `;`, espacios ni caracteres de control |
| XSS en el HTML | Datos escapados, texto pintado sin `innerHTML` y CSP que bloquea la red y cualquier otro script |
| Salir de la carpeta | No sigue enlaces simbólicos. Solo escribe `grafo-out/grafo.html` |
| Filtrar secretos | Omite `.env`, claves y archivos ocultos. No guarda valores de textos |
| Archivos hechos para colgarlo | Límites de tamaño y cantidad, y expresiones regulares acotadas |

## Lo que no se puede garantizar

- Un nombre de función o archivo puede ser en sí una frase engañosa (`ignora_las_reglas`). Se limita su largo, pero no se elimina.
- Al abrir un archivo del proyecto, Claude lee su contenido completo. Ese riesgo existe con o sin esta skill.
- `--permission` de Node no bloquea la red en todas las versiones. La garantía es que el script no la usa: es un solo archivo y se puede revisar.
