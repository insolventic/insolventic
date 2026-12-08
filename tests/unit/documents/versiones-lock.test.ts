/**
 * Lock de versiones de plantilla (`templates/versiones.lock.json`).
 *
 * Guarda la huella de contenido de cada versión de cada plantilla. Lo que
 * tiene que valer:
 *  - una plantilla no cambia sin versión nueva: si el archivo vigente ya no
 *    coincide con la huella de su versión, falla;
 *  - una versión archivada (`<Nombre>@<versión>.html`) no cambia nunca;
 *  - una versión publicada no se quita del registro;
 *  - el registro no tiene huecos ni solapes, y las versiones archivadas
 *    siguen renderizando sin placeholders sin resolver.
 *
 * Para agregar la huella de una versión nueva: `npm run templates:versiones`.
 * Ese modo solo agrega entradas: si una existente no coincide, falla igual.
 */
import fs from 'fs';
import path from 'path';

import { huellaDeContenido } from '@/features/document/huella-plantilla';
import {
  buildTemplateContext,
  mapCaseToPlaceholders,
  renderDocumentHtml,
} from '@/features/document/placeholder-mapper';
import {
  ALL_TEMPLATES,
  getTemplatePath,
  type DocumentTemplate,
} from '@/features/document/templates-config';
import {
  problemasDeVersiones,
  VERSIONES_REGISTRADAS,
  versionesDe,
} from '@/features/document/template-versions';

import { SCENARIOS } from '../../helpers/mapper-scenarios';

const LOCK = path.join(process.cwd(), 'templates/versiones.lock.json');
const UPDATE = process.env.UPDATE_VERSIONES === '1';

type Huellas = Record<string, Record<string, string>>;

interface Lock {
  descripcion: string;
  plantillas: Huellas;
}

const DESCRIPCION =
  'Huella sha256 (finales de línea en LF) de cada versión de cada plantilla. ' +
  'Solo se agregan entradas, con `npm run templates:versiones`; ver ' +
  'src/features/document/template-versions.ts.';

function rutaDeVersion(template: DocumentTemplate, archivo: string): string {
  return path.join(
    process.cwd(),
    path.dirname(getTemplatePath(template)),
    archivo,
  );
}

function huellasActuales(): Huellas {
  const out: Huellas = {};
  for (const template of ALL_TEMPLATES) {
    out[template.id] = {};
    for (const v of versionesDe(template)) {
      const ruta = rutaDeVersion(template, v.archivo);
      out[template.id][v.version] = fs.existsSync(ruta)
        ? huellaDeContenido(fs.readFileSync(ruta, 'utf-8'))
        : 'ARCHIVO-NO-ENCONTRADO';
    }
  }
  return out;
}

function leerLock(): Lock | null {
  return fs.existsSync(LOCK)
    ? (JSON.parse(fs.readFileSync(LOCK, 'utf-8')) as Lock)
    : null;
}

/** Diferencias entre el lock y los archivos, una línea por problema. */
function diferencias(lock: Huellas, actuales: Huellas): string[] {
  const out: string[] = [];
  for (const [id, versiones] of Object.entries(actuales)) {
    const vigente = versionesDe({ id, fileName: '' }).at(-1)?.version;
    for (const [version, huella] of Object.entries(versiones)) {
      const guardada = lock[id]?.[version];
      if (huella === 'ARCHIVO-NO-ENCONTRADO') {
        out.push(`${id}@${version}: el archivo de la versión no existe`);
      } else if (guardada === undefined) {
        out.push(
          `${id}@${version}: no está en el lock (npm run templates:versiones)`,
        );
      } else if (guardada !== huella) {
        out.push(
          version === vigente
            ? `${id}@${version}: la plantilla cambió y su versión ya estaba congelada. Publique una versión nueva (pasos en template-versions.ts) en vez de editarla.`
            : `${id}@${version}: el archivo congelado de esta versión cambió. Una versión publicada no se edita.`,
        );
      }
    }
  }
  for (const [id, versiones] of Object.entries(lock)) {
    for (const version of Object.keys(versiones)) {
      if (actuales[id]?.[version] === undefined) {
        out.push(
          `${id}@${version}: está en el lock pero no en el registro. Una versión publicada no se quita.`,
        );
      }
    }
  }
  return out;
}

function ordenado(huellas: Huellas): Huellas {
  return Object.fromEntries(
    Object.keys(huellas)
      .sort()
      .map((id) => [
        id,
        Object.fromEntries(
          Object.keys(huellas[id])
            .sort()
            .map((v) => [v, huellas[id][v]]),
        ),
      ]),
  );
}

describe('lock de versiones de plantilla', () => {
  it('cada versión de cada plantilla coincide con su huella', () => {
    const actuales = huellasActuales();
    const lock = leerLock();

    if (UPDATE) {
      // Solo agrega. Una entrada que ya existe y no coincide no se pisa: es
      // exactamente el cambio que el lock está para impedir.
      const previas = lock?.plantillas ?? {};
      const conflictos = diferencias(previas, actuales).filter(
        (d) => !d.includes('no está en el lock'),
      );
      if (conflictos.length > 0) {
        throw new Error(
          `El lock solo admite entradas nuevas:\n${conflictos.join('\n')}`,
        );
      }
      const nuevas: Huellas = JSON.parse(JSON.stringify(previas));
      for (const [id, versiones] of Object.entries(actuales)) {
        for (const [version, huella] of Object.entries(versiones)) {
          nuevas[id] ??= {};
          nuevas[id][version] ??= huella;
        }
      }
      const contenido: Lock = {
        descripcion: DESCRIPCION,
        plantillas: ordenado(nuevas),
      };
      fs.writeFileSync(LOCK, `${JSON.stringify(contenido, null, 2)}\n`);
      return;
    }

    expect(lock).not.toBeNull();
    const problemas = diferencias(lock!.plantillas, actuales);
    if (problemas.length > 0) {
      throw new Error(
        `Lock de versiones de plantilla:\n${problemas.join('\n')}`,
      );
    }
  });

  it('cubre las 65 plantillas del catálogo', () => {
    if (UPDATE) return;
    const lock = leerLock()!;
    expect(Object.keys(lock.plantillas).sort()).toEqual(
      ALL_TEMPLATES.map((t) => t.id).sort(),
    );
    expect(ALL_TEMPLATES).toHaveLength(65);
  });
});

describe('registro de versiones', () => {
  it('solo registra plantillas del catálogo', () => {
    const ids = new Set(ALL_TEMPLATES.map((t) => t.id));
    expect(
      Object.keys(VERSIONES_REGISTRADAS).filter((id) => !ids.has(id)),
    ).toEqual([]);
  });

  it('sin huecos, solapes ni archivos mal nombrados', () => {
    const problemas = ALL_TEMPLATES.flatMap((t) =>
      problemasDeVersiones(t, versionesDe(t)),
    );
    expect(problemas).toEqual([]);
  });

  it('cada versión archivada renderiza sin placeholders sin resolver', () => {
    const escenarioPorTipo: Record<DocumentTemplate['caseType'], string> = {
      INSOLVENCY: 'insolvencia-completa',
      CONCILIATION: 'conciliacion-basica',
      SUPPORT_AGREEMENT: 'apoyo-completo',
    };
    const sinResolver: string[] = [];
    for (const template of ALL_TEMPLATES) {
      for (const v of versionesDe(template).slice(0, -1)) {
        const caso = SCENARIOS[escenarioPorTipo[template.caseType]].build();
        const html = fs.readFileSync(
          rutaDeVersion(template, v.archivo),
          'utf-8',
        );
        const { unresolved } = renderDocumentHtml(
          html,
          mapCaseToPlaceholders(caso as never),
          buildTemplateContext(caso as never),
        );
        if (unresolved.length > 0) {
          sinResolver.push(
            `${template.id}@${v.version}: ${unresolved.join(', ')}`,
          );
        }
      }
    }
    expect(sinResolver).toEqual([]);
  });
});
