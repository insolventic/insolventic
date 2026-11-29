#!/usr/bin/env bash
# Release con guardas: ensayo en preview y ejecución en producción con el mismo
# script. Procedimiento: docs/RUNBOOK.md §8.
#
#   bash scripts/release/release.sh <preview|prod> <sha> <modo> [arg]
#
# Solo lectura:
#   precheck                 historial de migraciones, choques con la deriva,
#                            índices del ON CONFLICT, centros, conteos
#   estado                   prisma migrate status
#   verificar                scripts/imagenes-privadas/verificar.ts
#   firmas-simular <carpeta> cargar.ts sin --confirmar
#   respaldo                 pg_dump a .release/respaldos/ (escribe solo en disco local)
# Escriben en la base (exigen RELEASE_CONFIRMAR="<entorno>:<sha7>:<modo>"):
#   migrar                   precheck + prisma migrate deploy + estado
#   firmas-cargar <carpeta>  cargar.ts --confirmar + verificar
#   probar-rollback [sha]    solo preview: migrate deploy del código viejo
#                            (default origin/main) contra la base ya migrada
# Local, sin credenciales (Postgres temporal con initdb/pg_ctl locales):
#   probar-restauracion <archivo.dump>
#
# Guardas:
# - Hacen falta los dos prefijos de host (>= 8 caracteres, sin solaparse).
# - Del archivo del entorno se leen solo DATABASE_URL y DIRECT_URL, sin
#   ejecutarlo ni imprimirlas. Aborta si alguna no tiene el host del entorno o
#   si tiene el del otro.
# - respaldo solo deja el dump si pg_restore lo lee y tiene datos; migrar lo
#   vuelve a validar.
# - Prisma y tsx corren desde un worktree limpio en <sha> (nunca el working
#   copy), sin .env, con npm ci. Cada migration.sql en disco tiene que ser byte
#   a byte su blob (checksums de Prisma iguales a los del build de Vercel).
# - En prod, los modos que escriben exigen además que origin/dev sea <sha>.
# - migrar exige un respaldo de hoy del mismo entorno y vuelve a correr el
#   precheck justo antes; en prod exige RAMA_NEON_RESPALDO=<nombre de la rama
#   de backup creada en la consola de Neon>.
# - Todo lo que imprime queda en .release/logs/, con URLs y host ocultos.
set -euo pipefail

RAIZ="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$RAIZ"
ENTORNO="${1:-}"; SHA_ARG="${2:-}"; MODO="${3:-}"; ARG="${4:-}"

uso() { sed -n '2,22p' "$0" >&2; exit 2; }
abortar() { echo "ABORTO: $*" >&2; exit 1; }
[[ -n "$ENTORNO" && -n "$SHA_ARG" && -n "$MODO" ]] || uso

CONF="$RAIZ/scripts/release/release.conf"
[[ -f "$CONF" ]] || abortar "falta scripts/release/release.conf: copiá release.conf.example y completalo."
# shellcheck disable=SC1090
. "$CONF"

TS="$(date +%Y%m%d-%H%M%S)"; HOY="$(date +%Y%m%d)"
LOGS="$RAIZ/.release/logs"; RESPALDOS="$RAIZ/.release/respaldos"
mkdir -p "$LOGS" "$RESPALDOS"

# Los dos prefijos hacen falta siempre, también para trabajar solo en preview:
# con uno vacío o corto ("ep-"), la comparación de host acepta cualquier base,
# incluida la del otro entorno.
MIN_PREFIJO=8
for p in PREFIJO_HOST_PREVIEW PREFIJO_HOST_PROD; do
  valor="${!p:-}"
  [[ -n "$valor" ]] || abortar "falta $p en scripts/release/release.conf (hacen falta los dos prefijos)."
  ((${#valor} >= MIN_PREFIJO)) || abortar "$p es demasiado corto (mínimo $MIN_PREFIJO caracteres): coincidiría con otros hosts."
done
[[ "$PREFIJO_HOST_PROD" != "$PREFIJO_HOST_PREVIEW"* && "$PREFIJO_HOST_PREVIEW" != "$PREFIJO_HOST_PROD"* ]] \
  || abortar "los prefijos de host de prod y preview se solapan."

case "$ENTORNO" in
  preview) PREFIJO="$PREFIJO_HOST_PREVIEW"; OTRO_PREFIJO="$PREFIJO_HOST_PROD"; ENV_FILE="$RAIZ/$ENV_PREVIEW" ;;
  prod) PREFIJO="$PREFIJO_HOST_PROD"; OTRO_PREFIJO="$PREFIJO_HOST_PREVIEW"; ENV_FILE="$RAIZ/$ENV_PROD" ;;
  *) uso ;;
esac

git fetch -q origin
SHA="$(git rev-parse --verify --quiet "${SHA_ARG}^{commit}")" || abortar "no existe el commit $SHA_ARG."
SHA7="${SHA:0:7}"

LOG="$LOGS/$MODO-$ENTORNO-$SHA7-$TS.log"
exec > >(tee -a "$LOG") 2>&1
echo "== release.sh $ENTORNO $SHA7 $MODO — $(date -Iseconds)"
echo "   log: .release/logs/$(basename "$LOG")"

ocultar() {
  sed -E "s#postgres(ql)?://[^ \"']+#postgresql://***#g; s#(${PREFIJO_HOST_PREVIEW}${PREFIJO_HOST_PROD:+|$PREFIJO_HOST_PROD})[A-Za-z0-9.-]*#\1…#g"
}

confirmar() {
  local esperado="$ENTORNO:$SHA7:$MODO"
  [[ "${RELEASE_CONFIRMAR:-}" == "$esperado" ]] \
    || abortar "este modo escribe en la base de $ENTORNO. Para confirmar: RELEASE_CONFIRMAR=\"$esperado\""
  if [[ "$ENTORNO" == prod ]]; then
    [[ "$(git rev-parse origin/dev)" == "$SHA" ]] || abortar "origin/dev no es $SHA7: dev no está congelado en el SHA del release."
  fi
  echo "Confirmado: $esperado"
}

# --- worktree limpio en un SHA ------------------------------------------------
preparar_worktree() {  # $1 = SHA completo; deja la ruta en WT
  local sha="$1"
  WT="$RAIZ/.release/worktrees/${sha:0:7}"
  if [[ ! -d "$WT" ]]; then
    echo "Creando worktree en ${sha:0:7}…"
    git -c core.longpaths=true -c core.autocrlf=false worktree add -q --detach "$WT" "$sha"
  fi
  [[ "$(git -C "$WT" rev-parse HEAD)" == "$sha" ]] || abortar "el worktree $WT no está en ${sha:0:7}."
  [[ -z "$(git -C "$WT" status --porcelain --untracked-files=no)" ]] || abortar "el worktree $WT tiene cambios."
  local f
  for f in .env .env.local .env.development .env.production .env.preview; do
    [[ ! -e "$WT/$f" ]] || abortar "hay un $f en el worktree: Prisma o tsx podrían leerlo."
  done
  local _m _t blob ruta n=0
  while read -r _m _t blob ruta; do
    [[ "$(git -C "$WT" hash-object --no-filters "$ruta")" == "$blob" ]] \
      || abortar "$ruta en disco no es su blob (¿CRLF?)."
    n=$((n + 1))
  done < <(git -C "$WT" ls-tree -r "$sha" -- src/prisma/migrations)
  echo "Worktree ${sha:0:7}: $n archivos de migraciones idénticos a sus blobs."
  if [[ ! -f "$WT/node_modules/.release-npm-ci" ]]; then
    echo "npm ci en el worktree (una sola vez)…"
    (cd "$WT" && npm ci --no-audit --no-fund --loglevel=error 2>&1 | ocultar)
    touch "$WT/node_modules/.release-npm-ci"
  fi
}

# --- credenciales: se cargan sin imprimir --------------------------------------
cargar_credenciales() {
  [[ -f "$ENV_FILE" ]] || abortar "falta ${ENV_FILE#"$RAIZ"/}."
  local v
  for v in $(compgen -e | grep -E '^(DATABASE_URL|DIRECT_URL)' || true); do unset "$v"; done
  # Se leen solo las dos claves, sin ejecutar el archivo: un `source` correría
  # cualquier comando que tuviera y expandiría los `$` de los valores.
  local var host linea
  for var in DATABASE_URL DIRECT_URL; do
    linea="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$var[[:space:]]*=" "$ENV_FILE" | tail -1 || true)"
    linea="${linea#*=}"; linea="${linea%$'\r'}"
    linea="$(printf '%s' "$linea" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
    if [[ "$linea" =~ ^\"(.*)\"$ || "$linea" =~ ^\'(.*)\'$ ]]; then linea="${BASH_REMATCH[1]}"; fi
    export "$var=$linea"
  done
  for var in DATABASE_URL DIRECT_URL; do
    [[ -n "${!var}" ]] || abortar "$var está vacía o falta en ${ENV_FILE#"$RAIZ"/}."
    host="$(printf '%s' "${!var}" | sed -E 's#^[a-z]+://[^@]+@([^/:?]+).*#\1#')"
    [[ "$host" == "$PREFIJO"* ]] || abortar "$var no apunta a $ENTORNO ($PREFIJO…)."
    [[ "$host" != "$OTRO_PREFIJO"* ]] || abortar "$var de $ENTORNO apunta al host del otro entorno."
  done
  export PGCLIENTENCODING=UTF8 PGCONNECT_TIMEOUT=20
  echo "Host verificado: $PREFIJO… ($ENTORNO), DATABASE_URL y DIRECT_URL."
}

sql() { psql "$DIRECT_URL" -X -q -v ON_ERROR_STOP=1 -tA -F '|' "$@" 2>&1 | ocultar | tr -d '\r'; }
# Una consulta cuyo error aborta el script en vez de leerse como resultado.
# Uso: out="$(q "SELECT …")"
q() {
  local r
  if ! r="$(sql -c "$1")"; then echo "$r" >&2; abortar "falló una consulta a la base."; fi
  printf '%s\n' "$r"
}
prisma() { (cd "$WT" && npx --no-install prisma "$@" 2>&1 | ocultar); }
tsx_wt() { (cd "$WT" && npx --no-install tsx "$@" 2>&1 | ocultar); }
lista_sql() { local s="" x; for x in "$@"; do s+="${s:+,}'$x'"; done; printf '%s' "$s"; }

# Qué versión del archivo produjo un checksum aplicado: cada blob de la historia
# del migration.sql, tal cual (LF) o como lo deja el working copy de Windows
# (CRLF). Vacío si no es ninguna.
origen_checksum() {  # $1 = nombre de la migración, $2 = checksum en la base
  local p="src/prisma/migrations/$1/migration.sql" c
  for c in $(git log --all --format=%h -- "$p"); do
    git cat-file -e "$c:$p" 2>/dev/null || continue
    if [[ "$(git show "$c:$p" | sha256sum | cut -d' ' -f1)" == "$2" ]]; then echo "la de $c, en LF"; return; fi
    if [[ "$(git show "$c:$p" | sed 's/$/\r/' | sha256sum | cut -d' ' -f1)" == "$2" ]]; then
      echo "la de $c, en CRLF: se migró desde un working copy de Windows"; return
    fi
  done
}

# --- precheck ------------------------------------------------------------------
precheck() {
  local fallas=0 avisos=0
  ok() { echo "OK     $*"; }
  falla() { echo "FALLA  $*"; fallas=$((fallas + 1)); }
  aviso() { echo "AVISO  $*"; avisos=$((avisos + 1)); }

  echo "-- 1. Historial de migraciones contra $SHA7"
  declare -A ck_local=()
  local d n
  for d in "$WT"/src/prisma/migrations/*/; do
    n="$(basename "$d")"
    ck_local[$n]="$(sha256sum "$d/migration.sql" | cut -d' ' -f1)"
  done
  declare -A aplicada=()
  local nombre ck buena filas ultima="" out
  out="$(q "SELECT migration_name,
      max(checksum) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
      bool_or(finished_at IS NOT NULL AND rolled_back_at IS NULL), count(*)
    FROM _prisma_migrations GROUP BY 1 ORDER BY 1")"
  while IFS='|' read -r nombre ck buena filas; do
    if [[ -z "$nombre" ]]; then continue; fi
    aplicada[$nombre]=1
    if [[ "$nombre" > "$ultima" ]]; then ultima="$nombre"; fi
    if [[ -z "${ck_local[$nombre]:-}" ]]; then falla "aplicada en la base pero no existe en $SHA7: $nombre"
    elif [[ "$buena" != t ]]; then falla "sin una aplicación terminada (fallida sin resolver): $nombre"
    elif [[ "$ck" != "${ck_local[$nombre]}" ]]; then
      local origen; origen="$(origen_checksum "$nombre" "$ck")"
      if [[ -n "$origen" ]]; then
        aviso "$nombre se aplicó con otra versión del archivo ($origen). migrate deploy no revisa los checksums de lo ya aplicado."
      else
        falla "el checksum de $nombre no es el de ninguna versión del archivo en git (LF ni CRLF): se aplicó un SQL desconocido."
      fi
    fi
    if [[ "$filas" != 1 ]]; then aviso "$nombre tiene $filas filas en _prisma_migrations (hubo un resolve)."; fi
  done <<< "$out"
  ok "aplicadas en la base: ${#aplicada[@]}; en $SHA7: ${#ck_local[@]}."
  local pendientes=()
  for n in $(printf '%s\n' "${!ck_local[@]}" | LC_ALL=C sort); do
    if [[ -n "${aplicada[$n]:-}" ]]; then continue; fi
    pendientes+=("$n")
    if [[ ! "$n" > "$ultima" ]]; then falla "pendiente anterior a la última aplicada ($ultima): $n"; fi
  done
  if ((${#pendientes[@]})); then
    echo "       pendientes (${#pendientes[@]}):"; printf '         %s\n' "${pendientes[@]}"
  else
    ok "no hay migraciones pendientes."
  fi

  echo "-- 2. Lo que crean las pendientes no existe ya (deriva de db push)"
  local re_tabla='CREATE TABLE (IF NOT EXISTS )?"([^"]+)"'
  local re_indice='CREATE (UNIQUE )?INDEX (IF NOT EXISTS )?"([^"]+)"'
  local re_cons='CONSTRAINT "([^"]+)"'
  local re_alter='ALTER TABLE "([^"]+)"'
  local re_col='ADD COLUMN +(IF NOT EXISTS +)?"([^"]+)"'
  local re_ins='INSERT INTO "([^"]+)"'
  local re_conf='ON CONFLICT \(([^)]*)\)'
  local rels=() cons=() cols=() confl=() tabla="" tins="" l
  for n in "${pendientes[@]}"; do
    while IFS= read -r l; do
      l="${l%%--*}"
      if [[ "$l" =~ $re_tabla ]]; then rels+=("${BASH_REMATCH[2]}"); fi
      if [[ "$l" =~ $re_indice ]]; then rels+=("${BASH_REMATCH[3]}"); fi
      if [[ "$l" =~ $re_cons ]]; then cons+=("${BASH_REMATCH[1]}"); fi
      if [[ "$l" =~ $re_alter ]]; then tabla="${BASH_REMATCH[1]}"; fi
      if [[ "$l" =~ $re_col ]]; then cols+=("$tabla.${BASH_REMATCH[2]}"); fi
      if [[ "$l" =~ $re_ins ]]; then tins="${BASH_REMATCH[1]}"; fi
      if [[ "$l" =~ $re_conf ]]; then confl+=("$tins|${BASH_REMATCH[1]}"); fi
    done < "$WT/src/prisma/migrations/$n/migration.sql"
  done
  local x
  if ((${#rels[@]})); then
    out="$(q "SELECT relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
      WHERE s.nspname = 'public' AND relname IN ($(lista_sql "${rels[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then falla "ya existe la relación $x"; fi; done <<< "$out"
  fi
  if ((${#cons[@]})); then
    out="$(q "SELECT conname FROM pg_constraint c JOIN pg_namespace s ON s.oid = c.connamespace
      WHERE s.nspname = 'public' AND conname IN ($(lista_sql "${cons[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then falla "ya existe la constraint $x"; fi; done <<< "$out"
  fi
  if ((${#cols[@]})); then
    out="$(q "SELECT table_name || '.' || column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name || '.' || column_name IN ($(lista_sql "${cols[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then falla "ya existe la columna $x"; fi; done <<< "$out"
  fi
  ok "revisados: ${#rels[@]} tablas/índices, ${#cons[@]} constraints, ${#cols[@]} columnas."

  echo "-- 3. Índices únicos de los que depende cada ON CONFLICT"
  local par t c ordenadas hay
  for par in "${confl[@]}"; do
    t="${par%%|*}"; c="${par#*|}"
    ordenadas="$(printf '%s' "$c" | tr -d '" ' | tr ',' '\n' | LC_ALL=C sort | paste -sd, -)"
    hay="$(q "SELECT count(*) FROM pg_index i
        JOIN pg_class r ON r.oid = i.indrelid JOIN pg_namespace s ON s.oid = r.relnamespace
        WHERE s.nspname = 'public' AND r.relname = '$t' AND i.indisunique AND i.indpred IS NULL
          AND (SELECT string_agg(a.attname::text, ',' ORDER BY a.attname)
               FROM pg_attribute a WHERE a.attrelid = r.oid AND a.attnum = ANY (i.indkey)) = '$ordenadas'")"
    if [[ "$hay" =~ ^[1-9] ]]; then ok "$t ($ordenadas) tiene índice único."
    else falla "$t ($ordenadas) NO tiene índice único: el ON CONFLICT de la migración falla."; fi
  done
  ((${#confl[@]})) || ok "ninguna pendiente usa ON CONFLICT."

  echo "-- 4. Centros y rol Administrador"
  declare -A admins=()
  local slug cant
  out="$(q "SELECT t.slug, count(r.id) FILTER (WHERE r.name = 'Administrador')
    FROM \"Tenant\" t LEFT JOIN \"Role\" r ON r.\"tenantId\" = t.id GROUP BY t.slug ORDER BY 1")"
  while IFS='|' read -r slug cant; do
    if [[ -z "$slug" ]]; then continue; fi
    admins[$slug]="$cant"
  done <<< "$out"
  for slug in $CENTROS_ESPERADOS; do
    if [[ -z "${admins[$slug]:-}" ]]; then falla "no existe el centro $slug (firmas y membrete se resuelven por slug)."
    elif [[ "${admins[$slug]}" == 0 ]]; then falla "el centro $slug no tiene rol 'Administrador' (nadie recibiría el permiso de purga)."
    else ok "centro $slug con ${admins[$slug]} rol(es) Administrador."; fi
  done
  for slug in "${!admins[@]}"; do
    if [[ " $CENTROS_ESPERADOS " != *" $slug "* ]]; then aviso "centro no esperado en la base: $slug"; fi
  done

  echo "-- 5. Referencias (para comparar después)"
  q "SELECT 'Tenant', count(*) FROM \"Tenant\" UNION ALL SELECT 'User', count(*) FROM \"User\"
    UNION ALL SELECT 'Case', count(*) FROM \"Case\" UNION ALL SELECT 'Debtor', count(*) FROM \"Debtor\"
    UNION ALL SELECT 'Document', count(*) FROM \"Document\" UNION ALL SELECT 'payments', count(*) FROM payments
    UNION ALL SELECT 'permiso de purga', count(*) FROM \"Permission\" WHERE name = 'Eliminar casos definitivamente'" \
    | sed 's/^/       /'
  if [[ "$(q "SELECT to_regclass('public.imagenes_privadas') IS NOT NULL")" == t ]]; then
    q "SELECT 'imagenes_privadas', count(*) FROM imagenes_privadas" | sed 's/^/       /'
  fi

  echo "-- Resultado: $fallas falla(s), $avisos aviso(s)."
  ((fallas == 0)) || { echo "PRECHECK FALLÓ"; return 1; }
  echo "PRECHECK OK"
}

# Tablas con datos de un dump; 0 si pg_restore no lo puede leer.
contar_tablas_con_datos() {
  local n
  n="$( (pg_restore -l "$1" 2>/dev/null || true) | grep -c 'TABLE DATA' || true)"
  printf '%s' "${n:-0}"
}

carpeta_firmas() {
  [[ -n "$ARG" && -d "$ARG" ]] || abortar "falta la carpeta de firmas (4.º argumento)."
  local abs raiz wt
  abs="$(cygpath -m "$(cd "$ARG" && pwd)")"; raiz="$(cygpath -m "$RAIZ")"; wt="$(cygpath -m "$WT")"
  case "$abs" in
    "$wt"*|"$raiz"/src*|"$raiz"/templates*|"$raiz"/scripts*|"$raiz"/public*)
      abortar "la carpeta de firmas no puede estar en una ruta versionada." ;;
    "$raiz"/*)
      # Dentro del repo solo vale una carpeta ignorada (p. ej. privado/): un
      # `git add -A` publicaría las firmas en el repositorio público. Se
      # pregunta por un archivo neutro dentro de la carpeta y no por
      # "carpeta/": git 2.55 (Windows) da por ignorada una carpeta vacía
      # consultada con la barra. Un nombre de firma no sirve de sonda, porque
      # [Ff]irma*.png está ignorado en todo el repo.
      git -C "$RAIZ" check-ignore -q "${abs#"$raiz"/}/sonda-release.txt" \
        || abortar "la carpeta de firmas está dentro del repo y git no la ignora." ;;
  esac
  printf '%s' "$abs"
}

# --- modos --------------------------------------------------------------------
case "$MODO" in
  precheck)
    preparar_worktree "$SHA"; cargar_credenciales; precheck ;;
  estado)
    preparar_worktree "$SHA"; cargar_credenciales; prisma migrate status || true ;;
  respaldo)
    cargar_credenciales
    archivo="$RESPALDOS/neon-$ENTORNO-$TS.dump"
    echo "pg_dump $(pg_dump --version | tr -d '\r') → .release/respaldos/$(basename "$archivo")"
    # Se escribe aparte y solo toma el nombre final si se puede leer y tiene
    # datos: un dump cortado a mitad no debe contar como el respaldo del día.
    pg_dump "$DIRECT_URL" -Fc --no-owner --no-privileges -f "$archivo.parcial" 2>&1 | ocultar
    tablas="$(contar_tablas_con_datos "$archivo.parcial")"
    ((tablas > 0)) || { rm -f "$archivo.parcial"; abortar "el dump no se puede leer o no tiene datos; no se guardó."; }
    mv "$archivo.parcial" "$archivo"
    echo "Tablas con datos: $tablas"
    echo "Tamaño: $(wc -c < "$archivo") bytes; sha256: $(sha256sum "$archivo" | cut -c1-16)…"
    echo "Contiene datos personales de expedientes: queda en .release/ (ignorado por git) y se borra tras el release."
    ;;
  migrar)
    confirmar
    ultimo="$(ls -1 "$RESPALDOS"/neon-"$ENTORNO"-"$HOY"-*.dump 2>/dev/null | sort | tail -1 || true)"
    [[ -n "$ultimo" ]] || abortar "no hay respaldo de hoy de $ENTORNO. Corré primero: respaldo"
    tablas="$(contar_tablas_con_datos "$ultimo")"
    ((tablas > 0)) || abortar "el respaldo de hoy ($(basename "$ultimo")) no se puede leer o no tiene datos."
    echo "Respaldo de hoy validado: $(basename "$ultimo"), $tablas tablas con datos."
    if [[ "$ENTORNO" == prod ]]; then
      [[ -n "${RAMA_NEON_RESPALDO:-}" ]] || abortar "falta RAMA_NEON_RESPALDO (la rama de backup creada en la consola de Neon)."
      echo "Rama de backup en Neon declarada: $RAMA_NEON_RESPALDO (el script no puede comprobarla: se verifica en la consola)."
    fi
    preparar_worktree "$SHA"; cargar_credenciales
    precheck
    echo "-- prisma migrate deploy"
    prisma migrate deploy
    echo "-- estado después"
    prisma migrate status
    ;;
  firmas-simular)
    preparar_worktree "$SHA"; c="$(carpeta_firmas)"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/cargar.ts "$c" ;;
  firmas-cargar)
    confirmar; preparar_worktree "$SHA"; c="$(carpeta_firmas)"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/cargar.ts "$c" --confirmar
    echo "-- verificar"
    tsx_wt scripts/imagenes-privadas/verificar.ts ;;
  verificar)
    preparar_worktree "$SHA"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/verificar.ts ;;
  probar-rollback)
    [[ "$ENTORNO" == preview ]] || abortar "probar-rollback es solo para preview."
    confirmar
    viejo="$(git rev-parse --verify --quiet "${ARG:-origin/main}^{commit}")" || abortar "no existe ${ARG:-origin/main}."
    preparar_worktree "$viejo"; cargar_credenciales
    echo "-- migrate deploy del código viejo (${viejo:0:7}) contra la base migrada"
    set +e; prisma migrate deploy; rc=$?; set -e
    echo "migrate deploy salió con $rc (lo esperado: 0, sin aplicar nada)."
    prisma migrate status || true
    ((rc == 0)) || exit "$rc"
    ;;
  probar-restauracion)
    [[ -n "$ARG" && -f "$ARG" ]] || abortar "falta el archivo .dump (4.º argumento)."
    # Un servidor Postgres descartable, solo en 127.0.0.1, que se borra al
    # terminar: con initdb/pg_ctl locales si la instalación trae el servidor, o
    # con Docker si no. El pg_restore es siempre el local (lee el formato del
    # pg_dump local, que es más nuevo que el de la imagen).
    preparar_worktree "$SHA"
    mayor="$(pg_restore -l "$ARG" | sed -nE 's/^;[[:space:]]+Dumped from database version: ([0-9]+).*/\1/p' | head -1)"
    [[ -n "$mayor" ]] || abortar "no pude leer la versión del dump."
    echo "Dump de un Postgres $mayor."
    puerto=$((55000 + RANDOM % 1000))
    compartido="$(pg_config --sharedir 2>/dev/null | tr -d '\r' || true)"
    if command -v initdb >/dev/null && [[ -n "$compartido" && -f "$compartido/postgres.bki" ]]; then
      tmp="$(mktemp -d)"; datos="$(cygpath -w "$tmp/datos")"; registro="$(cygpath -w "$tmp/pg.log")"
      trap 'pg_ctl -D "$datos" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
      initdb -D "$datos" -U postgres -A trust -E UTF8 --no-locale >/dev/null
      pg_ctl -D "$datos" -o "-p $puerto -c listen_addresses=127.0.0.1" -l "$registro" -w start >/dev/null
      URL_TMP="postgresql://postgres@127.0.0.1:$puerto/postgres"
      echo "-- servidor temporal local (initdb) en 127.0.0.1:$puerto"
    elif docker info >/dev/null 2>&1; then
      nombre="release-restauracion-$TS"; clave="r$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
      trap 'docker rm -f "$nombre" >/dev/null 2>&1 || true' EXIT
      docker run -d --name "$nombre" -e POSTGRES_PASSWORD="$clave" -p "127.0.0.1:$puerto:5432" "postgres:$mayor-alpine" >/dev/null
      for _ in $(seq 1 60); do
        if docker exec "$nombre" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; then break; fi
        sleep 1
      done
      URL_TMP="postgresql://postgres:$clave@127.0.0.1:$puerto/postgres"
      echo "-- contenedor descartable postgres:$mayor-alpine ($nombre) en 127.0.0.1:$puerto"
    else
      abortar "no hay servidor Postgres local (la instalación trae solo el cliente) y Docker no está corriendo."
    fi
    export DATABASE_URL="$URL_TMP" DIRECT_URL="$URL_TMP"
    echo "-- pg_restore"
    set +e; pg_restore --no-owner --no-privileges -d "$DIRECT_URL" "$ARG" 2>&1 | ocultar | tail -5; set -e
    echo "-- conteos restaurados"
    sql -c "SELECT 'Tenant', count(*) FROM \"Tenant\" UNION ALL SELECT 'User', count(*) FROM \"User\"
      UNION ALL SELECT 'Case', count(*) FROM \"Case\" UNION ALL SELECT 'Debtor', count(*) FROM \"Debtor\"
      UNION ALL SELECT 'Document', count(*) FROM \"Document\" UNION ALL SELECT 'payments', count(*) FROM payments" | sed 's/^/       /'
    echo "-- migrate status sobre lo restaurado"
    prisma migrate status || true
    ;;
  *) uso ;;
esac
echo "== fin $MODO ($ENTORNO $SHA7)"
