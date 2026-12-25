/**
 * Superficie de nodemailer que este proyecto realmente usa.
 *
 * POR QUÉ EXISTE ESTE TEST. La auditoría de dependencias señaló
 * GHSA-8m3c-c648-2xjj (*"resolveContent() on a MailMessage bypasses
 * disableFileAccess/disableUrlAccess when called with the legacy signature"*)
 * como la única advisory de nodemailer con una ruta de explotación plausible
 * aquí. La conclusión fue que **no es alcanzable** en este código, y el upgrade
 * a 9.1.1 la cerró de todas formas.
 *
 * Lo que este test fija es la **premisa** de esa conclusión, no la conclusión:
 * que `email.ts` sigue mandando correos sin adjuntos, sin contenido por `path`
 * ni por `href`, y sin llamar a `resolveContent`. Si alguien agrega un adjunto
 * mañana, el razonamiento deja de valer — y este test falla, que es
 * exactamente el aviso que haría falta.
 *
 * Es un test de superficie, no de comportamiento: lee el código fuente. Esa
 * es la única forma de afirmar "no usamos esta API" sin montar un servidor
 * SMTP.
 *
 * Si cambiás cómo se crea o se pide el transporte (otro método que lo
 * construya, otro nombre para `getTransporter`), este test va a fallar a
 * propósito: revisá que lo nuevo siga usando solo `sendMail` y `verify`, y
 * ajustá las regex a esa forma, no las aflojes.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RUTA_EMAIL = join(process.cwd(), 'src', 'lib', 'email.ts');
const fuente = readFileSync(RUTA_EMAIL, 'utf8');

// Las regex de superficie miran código, no lo que un comentario diga de él.
// (`[^:]` antes de `//` deja en paz las URL.)
const codigo = fuente
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

/**
 * `nodemailer`, o una cláusula que solo trae tipos: `type { A }`,
 * `{ type A, type B }` o `nodemailer, { type A }`.
 */
function soloDefaultOTipos(clausula: string): boolean {
  const c = clausula.trim().replace(/\s+/g, ' ');
  if (c === 'nodemailer' || /^type \{[^}]*\}$/.test(c)) return true;
  const llaves = /^(?:nodemailer ?, ?)?\{([^}]*)\}$/.exec(c);
  if (!llaves) return false;
  const nombres = llaves[1]
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  return nombres.length > 0 && nombres.every((n) => n.startsWith('type '));
}

describe('src/lib/email.ts — superficie de nodemailer (GHSA-8m3c-c648-2xjj)', () => {
  it('no llama a resolveContent', () => {
    // La API vulnerable. El proyecto nunca la invoca directamente.
    expect(fuente).not.toContain('resolveContent');
  });

  it('no manda adjuntos', () => {
    // `disableFileAccess` / `disableUrlAccess` solo importan cuando el mensaje
    // lleva contenido que referencia un archivo o una URL. Sin adjuntos, la
    // opción no tiene nada que proteger y el bypass no tiene qué puentear.
    expect(fuente).not.toMatch(/\battachments\b/);
  });

  it('no usa contenido por `path` ni por `href`', () => {
    // Las dos formas con las que nodemailer lee un archivo local o una URL
    // remota para incrustarla en el mensaje.
    expect(fuente).not.toMatch(/^\s*path:/m);
    expect(fuente).not.toMatch(/^\s*href:/m);
  });

  it('solo usa createTransport y sendMail', () => {
    const llamadas = [...codigo.matchAll(/nodemailer\.(\w+)/g)].map(
      (m) => m[1],
    );
    // `createTransport` para construirlo. El tipo `Transporter` entra como
    // `import type`, sin pasar por el namespace.
    expect(new Set(llamadas)).toEqual(new Set(['createTransport']));
    expect(codigo).toContain('sendMail(');
  });

  it('de nodemailer solo importa el default y tipos', () => {
    // El chequeo de arriba mira los accesos `nodemailer.X`; una función
    // importada con nombre (`import { createTestAccount } from 'nodemailer'`)
    // o un submódulo se lo saltaría. Se admite cualquier estilo de import
    // que solo traiga tipos.
    const imports = [
      ...codigo.matchAll(
        /import\s+([^;]*?)\s+from\s+['"](nodemailer[^'"]*)['"]/g,
      ),
    ];
    expect(imports.length).toBeGreaterThan(0);
    for (const [, clausula, modulo] of imports) {
      expect(modulo).toBe('nodemailer');
      expect({ clausula, valida: soloDefaultOTipos(clausula) }).toEqual({
        clausula,
        valida: true,
      });
    }
    expect(codigo).not.toMatch(/require\(\s*['"]nodemailer/);
    expect(codigo).not.toMatch(/import\(\s*['"]nodemailer/);
    expect(codigo).not.toMatch(/export\s[^;]*from\s+['"]nodemailer/);
  });

  it('del transporte solo usa sendMail y verify', () => {
    // `use()` (plugins de compilación), `set()`, eventos... cambiarían qué
    // hace nodemailer con el mensaje. El transporte no pasa por ninguna
    // variable, ni al crearlo ni al usarlo: va directo a un campo de la clase
    // y se usa en la misma expresión, así sus métodos quedan a la vista.
    expect(codigo.match(/createTransport\b/g)).toHaveLength(1);
    const campo =
      /this\.(\w+)\s*(?:\?\?)?=\s*nodemailer\.createTransport\(/.exec(
        codigo,
      )?.[1];
    expect(campo).toBeDefined();

    const metodos = [
      ...codigo.matchAll(
        new RegExp(
          `(?:this\\.getTransporter\\(\\)|this\\.${campo})\\s*[!?]?\\s*\\.\\s*(\\w+)`,
          'g',
        ),
      ),
    ].map((m) => m[1]);
    expect(new Set(metodos)).toEqual(new Set(['sendMail', 'verify']));

    expect(codigo).toMatch(/this\.getTransporter\(\)/);
    expect(codigo).not.toMatch(
      /this\.getTransporter\(\)(?!\s*\.\s*(?:sendMail|verify)\()/,
    );
  });

  it('no llama a los métodos que alteran el envío', () => {
    // Los de `Mail` que cambian qué hace nodemailer con el mensaje: plugins
    // (`use`), opciones (`set`), eventos, proxy. No depende de por dónde
    // pase el transporte, así que atrapa también `createTransport(…).use(…)`
    // encadenado. Hoy `email.ts` no tiene ninguna de estas llamadas.
    expect(codigo).not.toMatch(
      /\.\s*(?:use|set|on|once|close|setupProxy)\s*\(/,
    );
  });

  it('el cuerpo del mensaje son solo los campos de texto', () => {
    // El objeto que se le pasa a sendMail: from / to / subject / text / html.
    // Nada que nodemailer tenga que "resolver" leyendo del disco o de la red.
    const sendMail = fuente.slice(fuente.indexOf('sendMail('));
    const cuerpo = sendMail.slice(0, sendMail.indexOf('});'));
    for (const clave of ['from', 'to', 'subject', 'text', 'html']) {
      expect(cuerpo).toContain(clave);
    }
    for (const prohibida of [
      'attachments',
      'alternatives',
      'raw',
      'icalEvent',
    ]) {
      expect(cuerpo).not.toContain(prohibida);
    }
  });

  it('nodemailer está en 9.1.1 o superior (cierra la advisory de resolveContent)', () => {
    // La advisory cubre `<9.1.0`. `npm audit fix` subió 9.0.3 -> 9.1.1 sin
    // cambiar el rango `^9.0.3` de package.json.
    const version = require('nodemailer/package.json').version as string;
    const [major, minor] = version.split('.').map(Number);
    expect(major).toBeGreaterThanOrEqual(9);
    if (major === 9) expect(minor).toBeGreaterThanOrEqual(1);
  });
});
