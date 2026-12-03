#!/usr/bin/env bash
# Release con guardas: el mismo script para el ensayo y para producción.
# Procedimiento: docs/RUNBOOK.md §8.
#
#   bash scripts/release/release.sh <preview|ensayo|prod> <sha> <modo> [arg]
#
# Entornos:
#   preview   la base de los deploys de Preview de Vercel
#   ensayo    una rama de Neon creada desde producción para ensayar el release
#             (única corrida que ejercita la deriva real); se borra al terminar
#   prod      producción
#
# Solo lectura:
#   precheck                 SHA publicable, historial de migraciones, choques
#                            con la deriva, índices del ON CONFLICT, centros,
#                            transacciones largas, conteos
#   estado                   prisma migrate status
#   verificar                scripts/imagenes-privadas/verificar.ts
#   firmas-simular <carpeta> cargar.ts sin --confirmar
#   respaldo                 pg_dump a .release/respaldos/ (escribe solo en disco local)
#   fichas-en-cero           expedientes cuyo deudor tiene ingresos en 0 (bug F6,
#                            #223): CSV en .release/informes/, sin nombres
# Escriben en la base (exigen RELEASE_CONFIRMAR="<entorno>:<sha7>:<modo>"):
#   migrar                   precheck + prisma migrate deploy + estado
#   resolver-revertida <migración>
#                            tras un migrar fallido: si no quedó nada de la
#                            migración, prisma migrate resolve --rolled-back
#   firmas-cargar <carpeta>  cargar.ts --confirmar + verificar
#   probar-rollback [sha]    preview o ensayo: migrate deploy del código viejo
#                            (default origin/main) contra la base ya migrada
# Local, sin credenciales (Postgres descartable con initdb o Docker):
#   probar-restauracion <archivo.dump>
#
# Guardas:
# - El host de DATABASE_URL y DIRECT_URL tiene que ser exactamente el endpoint
#   de Neon del entorno (ENDPOINT_* en release.conf), con o sin -pooler. Se
#   rechazan las URLs con varios hosts o con host=/hostaddr=/service= en la
#   query, y se borran las variables PG* heredadas.
# - Del archivo del entorno se leen solo esas dos claves, sin ejecutarlo ni
#   imprimirlas. release.conf no puede definir RELEASE_CONFIRMAR ni
#   RAMA_NEON_RESPALDO: tienen que venir de la línea de comandos.
# - respaldo solo deja el dump si pg_restore lo lee entero y tiene datos, y
#   guarda al lado los conteos de la base (.conteos) y las filas de cada tabla
#   (.tablas); migrar lo vuelve a validar y probar-restauracion compara las
#   filas restauradas tabla por tabla.
# - Prisma y tsx corren desde un worktree limpio en <sha> (nunca el working
#   copy), sin .env, sin archivos sin versionar en src/prisma y con npm ci.
#   Cada archivo de migración en disco tiene que ser byte a byte su blob
#   (checksums de Prisma iguales a los del build de Vercel).
# - En prod, los modos que escriben exigen además que el SHA se pueda publicar:
#   origin/dev en <sha>, origin/main ancestro, autor Insolventic y sin trailers.
# - migrar exige un respaldo de hoy del mismo entorno y vuelve a correr el
#   precheck justo antes; en prod exige RAMA_NEON_RESPALDO=<nombre de la rama
#   de backup creada en la consola de Neon>.
# - Todo lo que imprime queda en .release/logs/, con URLs y hosts ocultos.
set -euo pipefail
shopt -s inherit_errexit

# Lo que confirma una escritura viene de la línea de comandos, nunca del conf.
CONFIRMAR_CLI="${RELEASE_CONFIRMAR-}"; RAMA_CLI="${RAMA_NEON_RESPALDO-}"
for v in $(compgen -e | grep -E '^PG' || true); do unset "$v"; done

RAIZ="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$RAIZ"
ENTORNO="${1:-}"; SHA_ARG="${2:-}"; MODO="${3:-}"; ARG="${4:-}"

uso() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" >&2; exit 2; }
abortar() { echo "ABORTO: $*" >&2; exit 1; }
[[ -n "$ENTORNO" && -n "$SHA_ARG" && -n "$MODO" ]] || uso

CONF="$RAIZ/scripts/release/release.conf"
[[ -f "$CONF" ]] || abortar "falta scripts/release/release.conf: copiá release.conf.example y completalo."
unset RELEASE_CONFIRMAR RAMA_NEON_RESPALDO
# shellcheck disable=SC1090
. "$CONF"
[[ -z "${RELEASE_CONFIRMAR+x}" && -z "${RAMA_NEON_RESPALDO+x}" ]] \
  || abortar "release.conf no puede definir RELEASE_CONFIRMAR ni RAMA_NEON_RESPALDO: van en la línea de comandos."
RELEASE_CONFIRMAR="$CONFIRMAR_CLI"; RAMA_NEON_RESPALDO="$RAMA_CLI"
[[ -z "${PREFIJO_HOST_PREVIEW:-}${PREFIJO_HOST_PROD:-}" ]] \
  || abortar "release.conf usa PREFIJO_HOST_*: ahora son ENDPOINT_PREVIEW / ENDPOINT_PROD con el endpoint completo (ver release.conf.example)."

TS="$(date +%Y%m%d-%H%M%S)"; HOY="$(date +%Y%m%d)"
LOGS="$RAIZ/.release/logs"; RESPALDOS="$RAIZ/.release/respaldos"
mkdir -p "$LOGS" "$RESPALDOS"

# Endpoints: cada uno con forma de endpoint de Neon y distinto de los otros.
declare -A ENDPOINTS=()
for p in PREVIEW PROD ENSAYO; do
  v="ENDPOINT_$p"; e="${!v:-}"
  [[ -n "$e" ]] || continue
  [[ "$e" =~ ^ep-[a-z0-9]+(-[a-z0-9]+)+$ && "$e" != *-pooler ]] \
    || abortar "ENDPOINT_$p no es un endpoint de Neon (ep-…, sin -pooler ni dominio)."
  for otro in "${!ENDPOINTS[@]}"; do
    [[ "${ENDPOINTS[$otro]}" != "$e" ]] || abortar "ENDPOINT_$p y ENDPOINT_$otro son el mismo endpoint."
  done
  ENDPOINTS[$p]="$e"
done

case "$ENTORNO" in
  preview) ENDPOINT="${ENDPOINT_PREVIEW:-}"; ENV_FILE="$RAIZ/${ENV_PREVIEW:-}" ;;
  ensayo) ENDPOINT="${ENDPOINT_ENSAYO:-}"; ENV_FILE="$RAIZ/${ENV_ENSAYO:-}" ;;
  prod) ENDPOINT="${ENDPOINT_PROD:-}"; ENV_FILE="$RAIZ/${ENV_PROD:-}" ;;
  *) uso ;;
esac
[[ -n "$ENDPOINT" ]] || abortar "falta ENDPOINT_${ENTORNO^^} en scripts/release/release.conf."

git fetch -q origin
SHA="$(git rev-parse --verify --quiet "${SHA_ARG}^{commit}")" || abortar "no existe el commit $SHA_ARG."
SHA7="${SHA:0:7}"

LOG="$LOGS/$MODO-$ENTORNO-$SHA7-$TS.log"
exec > >(tee -a "$LOG") 2>&1
echo "== release.sh $ENTORNO $SHA7 $MODO — $(date -Iseconds)"
echo "   log: .release/logs/$(basename "$LOG")"

# URLs completas y endpoints de Neon fuera de la salida.
ocultar() { sed -E "s#postgres(ql)?://[^ \"']+#postgresql://***#g; s#(^|[^a-z0-9])ep-[a-z0-9]+(-[a-z0-9]+)*#\1ep-…#g"; }

# Lo que tiene que cumplir el SHA para llegar a main y publicarse. Imprime un
# problema por línea; nada si está bien.
problemas_para_publicar() {
  [[ "$(git rev-parse origin/dev)" == "$SHA" ]] || echo "origin/dev no es $SHA7: dev no está congelado en el SHA del release."
  git merge-base --is-ancestor origin/main "$SHA" || echo "origin/main no es ancestro de $SHA7: el push <sha>:main no sería fast-forward."
  local autor; autor="$(git log -1 --format='%an <%ae>' "$SHA")"
  [[ "$autor" == 'Insolventic <insolvenic@gmail.com>' ]] \
    || echo "el autor de $SHA7 es «$autor»: Vercel Hobby deja el deploy en Blocked (RUNBOOK §4.1)."
  # El mensaje va a una variable: con pipefail, un `git log | grep -q` puede
  # dar falso si grep cierra el pipe antes de que git termine de escribir.
  local mensaje; mensaje="$(git log -1 --format=%B "$SHA")"
  if grep -qiE 'co-authored-by|generated with' <<< "$mensaje" || grep -qF '🤖' <<< "$mensaje"; then
    echo "el mensaje de $SHA7 tiene un trailer de coautoría o de herramienta (CLAUDE.md)."
  fi
}

confirmar() {
  local esperado="$ENTORNO:$SHA7:$MODO"
  [[ "${RELEASE_CONFIRMAR:-}" == "$esperado" ]] \
    || abortar "este modo escribe en la base de $ENTORNO. Para confirmar: RELEASE_CONFIRMAR=\"$esperado\""
  if [[ "$ENTORNO" == prod ]]; then
    local problemas; problemas="$(problemas_para_publicar)"
    [[ -z "$problemas" ]] || { echo "$problemas" >&2; abortar "el SHA no se puede publicar: se corrige antes de escribir en producción."; }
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
  # Sin su .git, `git -C` subiría hasta el repositorio principal.
  [[ "$(git -C "$WT" rev-parse --show-toplevel)" -ef "$WT" ]] || abortar "$WT no es un worktree propio."
  [[ "$(git -C "$WT" rev-parse HEAD)" == "$sha" ]] || abortar "el worktree $WT no está en ${sha:0:7}."
  [[ -z "$(git -C "$WT" status --porcelain --untracked-files=no)" ]] || abortar "el worktree $WT tiene cambios."
  # Prisma aplica lo que encuentra en la carpeta, versionado o no.
  [[ -z "$(git -C "$WT" status --porcelain --untracked-files=all -- src/prisma)" ]] \
    || abortar "el worktree $WT tiene archivos sin versionar en src/prisma."
  local f
  for f in .env .env.local .env.development .env.production .env.preview; do
    [[ ! -e "$WT/$f" ]] || abortar "hay un $f en el worktree: Prisma o tsx podrían leerlo."
  done
  local arbol _m _t blob ruta n=0 en_disco
  arbol="$(git -C "$WT" ls-tree -r "$sha" -- src/prisma/migrations)"
  while read -r _m _t blob ruta; do
    [[ -n "$ruta" ]] || continue
    [[ "$(git -C "$WT" hash-object --no-filters "$ruta")" == "$blob" ]] \
      || abortar "$ruta en disco no es su blob (¿CRLF?)."
    n=$((n + 1))
  done <<< "$arbol"
  en_disco="$(find "$WT/src/prisma/migrations" -type f | wc -l | tr -d ' ')"
  ((n > 0 && n == en_disco)) || abortar "migraciones: $n archivos versionados y $en_disco en disco."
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
  local var linea hosts query host endpoint re_query='[?&](host|hostaddr|service)='
  for var in DATABASE_URL DIRECT_URL; do
    linea="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$var[[:space:]]*=" "$ENV_FILE" | tail -1 || true)"
    linea="${linea#*=}"; linea="${linea%$'\r'}"
    linea="$(printf '%s' "$linea" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
    if [[ "$linea" =~ ^\"(.*)\"$ || "$linea" =~ ^\'(.*)\'$ ]]; then linea="${BASH_REMATCH[1]}"; fi
    export "$var=$linea"
  done
  for var in DATABASE_URL DIRECT_URL; do
    [[ -n "${!var}" ]] || abortar "$var está vacía o falta en ${ENV_FILE#"$RAIZ"/}."
    [[ "${!var}" =~ ^postgres(ql)?://[^@/]+@([^/?]+)(/[^?]*)?(\?.*)?$ ]] \
      || abortar "$var no tiene la forma postgresql://usuario:clave@host/base."
    hosts="${BASH_REMATCH[2]}"; query="${BASH_REMATCH[4]}"
    [[ "$hosts" != *,* ]] || abortar "$var tiene varios hosts."
    shopt -s nocasematch
    if [[ "$query" =~ $re_query ]]; then
      shopt -u nocasematch; abortar "$var cambia el host desde la query (host=, hostaddr= o service=)."
    fi
    shopt -u nocasematch
    host="${hosts%%:*}"; endpoint="${host%%.*}"; endpoint="${endpoint%-pooler}"
    [[ "$endpoint" == "$ENDPOINT" ]] || abortar "$var no apunta al endpoint de $ENTORNO."
  done
  export PGCLIENTENCODING=UTF8 PGCONNECT_TIMEOUT=20
  echo "Endpoint verificado: el de $ENTORNO, en DATABASE_URL y DIRECT_URL."
}

sql() { psql "$DIRECT_URL" -X -q -v ON_ERROR_STOP=1 -tA -F '|' "$@" 2>&1 | ocultar | tr -d '\r'; }
# Una consulta cuyo error aborta el script en vez de leerse como resultado.
# Uso: out="$(q "SELECT …")"; nunca dentro de [[ ]] ni de un if.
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

# Lo que crean unas migraciones, leído de su SQL. Deja REL (tablas e índices),
# CONS, COLS (tabla.columna) y CONFL (tabla|columnas de cada ON CONFLICT).
leer_objetos() {
  REL=(); CONS=(); COLS=(); CONFL=()
  local re_tabla='CREATE TABLE (IF NOT EXISTS )?"([^"]+)"'
  local re_indice='CREATE (UNIQUE )?INDEX (IF NOT EXISTS )?"([^"]+)"'
  local re_cons='CONSTRAINT "([^"]+)"'
  local re_alter='ALTER TABLE "([^"]+)"'
  local re_col='ADD COLUMN +(IF NOT EXISTS +)?"([^"]+)"'
  local re_ins='INSERT INTO "([^"]+)"'
  local re_conf='ON CONFLICT \(([^)]*)\)'
  local n l tabla="" tins=""
  for n in "$@"; do
    while IFS= read -r l; do
      l="${l%%--*}"
      if [[ "$l" =~ $re_tabla ]]; then REL+=("${BASH_REMATCH[2]}"); fi
      if [[ "$l" =~ $re_indice ]]; then REL+=("${BASH_REMATCH[3]}"); fi
      if [[ "$l" =~ $re_cons ]]; then CONS+=("${BASH_REMATCH[1]}"); fi
      if [[ "$l" =~ $re_alter ]]; then tabla="${BASH_REMATCH[1]}"; fi
      if [[ "$l" =~ $re_col ]]; then COLS+=("$tabla.${BASH_REMATCH[2]}"); fi
      if [[ "$l" =~ $re_ins ]]; then tins="${BASH_REMATCH[1]}"; fi
      if [[ "$l" =~ $re_conf ]]; then CONFL+=("$tins|${BASH_REMATCH[1]}"); fi
    done < "$WT/src/prisma/migrations/$n/migration.sql"
  done
}

# Cuáles de REL, CONS y COLS ya existen en la base. Deja EXISTENTES.
buscar_existentes() {
  EXISTENTES=()
  local out x
  if ((${#REL[@]})); then
    out="$(q "SELECT relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
      WHERE s.nspname = 'public' AND relname IN ($(lista_sql "${REL[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then EXISTENTES+=("la relación $x"); fi; done <<< "$out"
  fi
  if ((${#CONS[@]})); then
    out="$(q "SELECT conname FROM pg_constraint c JOIN pg_namespace s ON s.oid = c.connamespace
      WHERE s.nspname = 'public' AND conname IN ($(lista_sql "${CONS[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then EXISTENTES+=("la constraint $x"); fi; done <<< "$out"
  fi
  if ((${#COLS[@]})); then
    out="$(q "SELECT table_name || '.' || column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name || '.' || column_name IN ($(lista_sql "${COLS[@]}"))")"
    while IFS= read -r x; do if [[ -n "$x" ]]; then EXISTENTES+=("la columna $x"); fi; done <<< "$out"
  fi
}

# Conteos de referencia, uno por línea (nombre|n). Las tablas que trae este
# release se cuentan solo si existen.
conteos() {
  local consulta="SELECT 'Tenant', count(*) FROM \"Tenant\" UNION ALL SELECT 'User', count(*) FROM \"User\"
    UNION ALL SELECT 'Case', count(*) FROM \"Case\" UNION ALL SELECT 'Debtor', count(*) FROM \"Debtor\"
    UNION ALL SELECT 'Document', count(*) FROM \"Document\" UNION ALL SELECT 'payments', count(*) FROM payments
    UNION ALL SELECT 'permiso de purga', count(*) FROM \"Permission\" WHERE name = 'Eliminar casos definitivamente'"
  local t existe
  for t in imagenes_privadas aceptaciones_documentos_legales; do
    existe="$(q "SELECT to_regclass('public.$t') IS NOT NULL")"
    if [[ "$existe" == t ]]; then consulta+=" UNION ALL SELECT '$t', count(*) FROM $t"; fi
  done
  # Los casos en la papelera: antes de un rollback hay que saber si hay
  # (RUNBOOK §8.3, paso 5).
  existe="$(q "SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'Case' AND column_name = 'deleted_at'")"
  if [[ "$existe" == 1 ]]; then
    consulta+=" UNION ALL SELECT 'Case en la papelera', count(*) FROM \"Case\" WHERE deleted_at IS NOT NULL"
  fi
  q "$consulta"
}

# Filas de cada tabla del esquema public, una por línea (tabla|n), con
# count(*) exacto y no la estimación de pg_class. Orden con COLLATE "C" para
# que no dependa del locale del servidor (Neon y el Postgres local difieren).
# Es lo que compara probar-restauracion tabla por tabla.
conteos_por_tabla() {
  q "SELECT c.relname, (xpath('/row/n/text()', query_to_xml(
       format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text
     FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind = 'r'
     ORDER BY c.relname COLLATE \"C\""
}

# --- precheck ------------------------------------------------------------------
precheck() {
  local fallas=0 avisos=0
  ok() { echo "OK     $*"; }
  falla() { echo "FALLA  $*"; fallas=$((fallas + 1)); }
  aviso() { echo "AVISO  $*"; avisos=$((avisos + 1)); }
  local out x

  echo "-- 0. El SHA se puede publicar en main"
  out="$(problemas_para_publicar)"
  if [[ -z "$out" ]]; then ok "dev en $SHA7, main ancestro, autor Insolventic, sin trailers."
  else
    while IFS= read -r x; do
      if [[ "$ENTORNO" == prod ]]; then falla "$x"; else aviso "$x (en prod bloquea)"; fi
    done <<< "$out"
  fi

  echo "-- 1. Historial de migraciones contra $SHA7"
  declare -A ck_local=()
  local d n
  for d in "$WT"/src/prisma/migrations/*/; do
    n="$(basename "$d")"
    ck_local[$n]="$(sha256sum "$d/migration.sql" | cut -d' ' -f1)"
  done
  declare -A aplicada=()
  local nombre ck buena filas ultima=""
  out="$(q "SELECT migration_name,
      max(checksum) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
      bool_or(finished_at IS NOT NULL AND rolled_back_at IS NULL), count(*)
    FROM _prisma_migrations GROUP BY 1 ORDER BY 1")"
  while IFS='|' read -r nombre ck buena filas; do
    if [[ -z "$nombre" ]]; then continue; fi
    aplicada[$nombre]=1
    if [[ "$nombre" > "$ultima" ]]; then ultima="$nombre"; fi
    if [[ -z "${ck_local[$nombre]:-}" ]]; then falla "aplicada en la base pero no existe en $SHA7: $nombre"
    elif [[ "$buena" != t ]]; then falla "sin una aplicación terminada (fallida sin resolver: modo resolver-revertida): $nombre"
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
    if [[ "$ENTORNO" != prod ]]; then
      aviso "en $ENTORNO, migrar no va a aplicar nada: esto no ensaya la migración (RUNBOOK §8.3, paso 2: ensayo sobre una rama de producción)."
    fi
  fi

  echo "-- 2. Lo que crean las pendientes no existe ya (deriva de db push)"
  leer_objetos "${pendientes[@]}"
  buscar_existentes
  for x in "${EXISTENTES[@]}"; do falla "ya existe $x"; done
  ok "revisados: ${#REL[@]} tablas/índices, ${#CONS[@]} constraints, ${#COLS[@]} columnas."

  echo "-- 3. Índices únicos de los que depende cada ON CONFLICT"
  local par t c ordenadas hay
  for par in "${CONFL[@]}"; do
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
  ((${#CONFL[@]})) || ok "ninguna pendiente usa ON CONFLICT."

  echo "-- 4. Centros y rol Administrador"
  declare -A admins=()
  local slug cant
  out="$(q "SELECT t.slug, count(r.id) FILTER (WHERE r.name = 'Administrador')
    FROM \"Tenant\" t LEFT JOIN \"Role\" r ON r.\"tenantId\" = t.id GROUP BY t.slug ORDER BY 1")"
  while IFS='|' read -r slug cant; do
    if [[ -z "$slug" ]]; then continue; fi
    admins[$slug]="$cant"
  done <<< "$out"
  if [[ -z "${CENTROS_ESPERADOS// /}" ]]; then falla "CENTROS_ESPERADOS está vacío en release.conf."; fi
  for slug in ${CENTROS_ESPERADOS:-}; do
    if [[ -z "${admins[$slug]:-}" ]]; then falla "no existe el centro $slug (firmas y membrete se resuelven por slug)."
    elif [[ "${admins[$slug]}" == 0 ]]; then falla "el centro $slug no tiene rol 'Administrador' (nadie recibiría el permiso de purga)."
    else ok "centro $slug con ${admins[$slug]} rol(es) Administrador."; fi
  done
  for slug in "${!admins[@]}"; do
    if [[ " ${CENTROS_ESPERADOS:-} " != *" $slug "* ]]; then aviso "centro no esperado en la base: $slug"; fi
  done

  echo "-- 5. Transacciones abiertas hace más de 60 s"
  # Prisma no deja fijar un lock_timeout: el ALTER TABLE "Case" esperaría a una
  # transacción larga y detrás de él se encolaría toda la app.
  out="$(q "SELECT count(*) FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()
      AND xact_start < now() - interval '60 seconds'")"
  if [[ "$out" == 0 ]]; then ok "ninguna."
  else falla "$out transacción(es) abiertas hace más de 60 s: el ALTER TABLE las esperaría con la app bloqueada detrás."; fi

  echo "-- 6. Referencias (para comparar después)"
  out="$(conteos)"
  printf '%s\n' "$out" | sed 's/^/       /'

  echo "-- Resultado: $fallas falla(s), $avisos aviso(s)."
  ((fallas == 0)) || { echo "PRECHECK FALLÓ"; return 1; }
  echo "PRECHECK OK"
}

# Tablas con datos de un dump; 0 si pg_restore no lo puede leer entero. El TOC
# solo (pg_restore -l) no alcanza: en -Fc va al principio y un dump cortado lo
# conserva.
contar_tablas_con_datos() {
  pg_restore -f - "$1" > /dev/null 2>&1 || { printf 0; return; }
  local n
  n="$( (pg_restore -l "$1" 2>/dev/null || true) | grep -c 'TABLE DATA' || true)"
  printf '%s' "${n:-0}"
}

carpeta_firmas() {
  [[ -n "$ARG" && -d "$ARG" ]] || abortar "falta la carpeta de firmas (4.º argumento)."
  local abs raiz wt rel
  abs="$(cygpath -m "$(cd "$ARG" && pwd)")"; raiz="$(cygpath -m "$RAIZ")"; wt="$(cygpath -m "$WT")"
  # Windows no distingue mayúsculas en las rutas: se compara en minúsculas.
  case "${abs,,}" in
    "${wt,,}"*|"${raiz,,}"/src*|"${raiz,,}"/templates*|"${raiz,,}"/scripts*|"${raiz,,}"/public*)
      abortar "la carpeta de firmas no puede estar en una ruta versionada." ;;
    "${raiz,,}"/*)
      # Dentro del repo solo vale una carpeta ignorada (p. ej. privado/): un
      # `git add -A` publicaría las firmas en el repositorio público. Se
      # pregunta por un archivo neutro dentro de la carpeta y no por
      # "carpeta/": git 2.55 (Windows) da por ignorada una carpeta vacía
      # consultada con la barra. Un nombre de firma no sirve de sonda, porque
      # [Ff]irma*.png está ignorado en todo el repo.
      rel="${abs:${#raiz}+1}"
      git -C "$RAIZ" check-ignore -q "$rel/sonda-release.txt" \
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
    # Los conteos, justo antes del dump: probar-restauracion los compara.
    referencia="$(conteos)"
    por_tabla="$(conteos_por_tabla)"
    # Se escribe aparte y solo toma el nombre final si se puede leer y tiene
    # datos: un dump cortado a mitad no debe contar como el respaldo del día.
    pg_dump "$DIRECT_URL" -Fc --no-owner --no-privileges -f "$archivo.parcial" 2>&1 | ocultar
    tablas="$(contar_tablas_con_datos "$archivo.parcial")"
    ((tablas > 0)) || { rm -f "$archivo.parcial"; abortar "el dump no se puede leer entero o no tiene datos; no se guardó."; }
    mv "$archivo.parcial" "$archivo"
    printf '%s\n' "$referencia" > "$archivo.conteos"
    printf '%s\n' "$por_tabla" > "$archivo.tablas"
    # pg_dump toma su snapshot al empezar: si la base cambió entre el conteo y
    # el final del dump, la comparación de probar-restauracion puede diferir
    # sin que el respaldo esté mal. Se avisa acá para no confundirlo después.
    despues="$(conteos_por_tabla)"
    if [[ "$despues" != "$por_tabla" ]]; then
      echo "AVISO  la base cambió mientras se tomaba el respaldo; estas tablas tenían otras filas al terminar:"
      diff <(printf '%s\n' "$por_tabla") <(printf '%s\n' "$despues") | sed 's/^/       /' || true
    fi
    echo "Conteos por tabla: $(printf '%s\n' "$por_tabla" | wc -l | tr -d ' ') tablas, en $(basename "$archivo").tablas"
    echo "Tablas con datos: $tablas"
    echo "Tamaño: $(wc -c < "$archivo") bytes; sha256: $(sha256sum "$archivo" | cut -c1-16)…"
    echo "Contiene datos personales de expedientes: queda en .release/ (ignorado por git) y se borra en el cierre (RUNBOOK §8.3, paso 6)."
    ;;
  migrar)
    confirmar
    ultimo="$(ls -1 "$RESPALDOS"/neon-"$ENTORNO"-"$HOY"-*.dump 2>/dev/null | sort | tail -1 || true)"
    [[ -n "$ultimo" ]] || abortar "no hay respaldo de hoy de $ENTORNO. Corré primero: respaldo"
    tablas="$(contar_tablas_con_datos "$ultimo")"
    ((tablas > 0)) || abortar "el respaldo de hoy ($(basename "$ultimo")) no se puede leer entero o no tiene datos."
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
  resolver-revertida)
    [[ "$ARG" =~ ^[0-9]{14}_[a-z0-9_]+$ ]] || abortar "falta el nombre de la migración (4.º argumento), p. ej. 20261109000000_case_papelera."
    confirmar; preparar_worktree "$SHA"; cargar_credenciales
    [[ -f "$WT/src/prisma/migrations/$ARG/migration.sql" ]] || abortar "no existe la migración $ARG en $SHA7."
    out="$(q "SELECT count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL),
        count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)
      FROM _prisma_migrations WHERE migration_name = '$ARG'")"
    fallidas="${out%%|*}"; aplicadas="${out#*|}"
    ((aplicadas == 0)) || abortar "$ARG figura como aplicada: no hay nada que revertir."
    ((fallidas > 0)) || abortar "$ARG no tiene una aplicación fallida sin resolver."
    echo "-- el error que dejó Prisma"
    out="$(q "SELECT started_at, left(coalesce(logs, ''), 600) FROM _prisma_migrations
      WHERE migration_name = '$ARG' AND finished_at IS NULL AND rolled_back_at IS NULL ORDER BY started_at DESC LIMIT 1")"
    printf '%s\n' "$out" | sed 's/^/       /'
    # Prisma manda cada migración como un solo script y, sin COMMIT ni
    # CONCURRENTLY (ninguna de este repo los tiene), Postgres la revierte
    # entera si falla. Se comprueba igual: si quedó algo de lo que crea, no
    # está revertida y marcarla así haría que el próximo deploy choque.
    echo "-- lo que crea la migración no quedó en la base"
    leer_objetos "$ARG"; buscar_existentes
    if ((${#EXISTENTES[@]})); then
      printf '       existe %s\n' "${EXISTENTES[@]}"
      abortar "$ARG quedó a medias: no se marca revertida. Restaurar desde la rama de backup de Neon (RUNBOOK §3.1) y decidir con el dueño."
    fi
    echo "OK     ninguna de sus ${#REL[@]} tablas/índices, ${#CONS[@]} constraints y ${#COLS[@]} columnas existe."
    echo "       (Un UPDATE, un DROP o un INSERT no se ven desde acá: revisar el SQL de $ARG.)"
    prisma migrate resolve --rolled-back "$ARG"
    prisma migrate status || true
    echo "Marcada como revertida. Corregir la causa y volver a correr migrar con un SHA nuevo, desde el precheck."
    ;;
  firmas-simular)
    preparar_worktree "$SHA"; c="$(carpeta_firmas)"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/cargar.ts "$c" ;;
  firmas-cargar)
    confirmar; preparar_worktree "$SHA"; c="$(carpeta_firmas)"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/cargar.ts "$c" --confirmar
    echo "-- verificar"
    tsx_wt scripts/imagenes-privadas/verificar.ts ;;
  fichas-en-cero)
    # Hasta #223, crear un caso dejaba en 0 los ingresos y gastos de la ficha
    # del deudor. Esto lista los expedientes afectados para que cada centro los
    # revise. Solo número de caso y fechas: el nombre y la cédula se ven en la
    # app. Un 0 legítimo ("no tiene ingresos") también aparece: lo decide el
    # centro, no el script.
    cargar_credenciales
    INFORMES="$RAIZ/.release/informes"; mkdir -p "$INFORMES"
    csv="$INFORMES/fichas-en-cero-$ENTORNO-$TS.csv"
    out="$(q "SELECT t.slug, c.\"caseNumber\", to_char(c.\"createdDate\", 'YYYY-MM-DD'),
        d.\"monthlyIncome\", coalesce(d.\"monthlyExpenses\"::text, ''),
        CASE WHEN c.deleted_at IS NULL THEN 'activo' ELSE 'papelera' END
      FROM \"Debtor\" d
      JOIN \"Case\" c ON c.\"debtorId\" = d.id
      JOIN \"Tenant\" t ON t.id = d.\"tenantId\"
      WHERE d.\"monthlyIncome\" = 0
      ORDER BY t.slug, c.\"createdDate\"")"
    { echo 'centro,caso,creado,ingresos_deudor,gastos_deudor,estado'
      if [[ -n "$out" ]]; then printf '%s\n' "$out" | tr '|' ','; fi; } > "$csv"
    echo "-- expedientes con el deudor en ingresos 0, por centro:"
    if [[ -n "$out" ]]; then printf '%s\n' "$out" | cut -d'|' -f1 | sort | uniq -c | sed 's/^/       /'
    else echo "       ninguno"; fi
    echo "Lista en .release/informes/$(basename "$csv"). Se entrega a cada centro y se borra en el cierre."
    ;;
  verificar)
    preparar_worktree "$SHA"; cargar_credenciales
    tsx_wt scripts/imagenes-privadas/verificar.ts ;;
  probar-rollback)
    [[ "$ENTORNO" != prod ]] || abortar "probar-rollback es solo para preview o ensayo."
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
      nombre="insolventic-restore-test-$TS"; clave="r$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
      # Un puerto que no publique ningún otro contenedor de la máquina, que
      # puede tener los de otros proyectos levantados.
      ocupados="$(docker ps --format '{{.Ports}}')"
      while grep -q ":$puerto->" <<< "$ocupados"; do puerto=$((55000 + RANDOM % 1000)); done
      # -v: la imagen declara un volumen para los datos, y sin -v quedaría
      # huérfano con la copia restaurada adentro.
      trap 'docker rm -f -v "$nombre" >/dev/null 2>&1 || true' EXIT
      docker run -d --name "$nombre" --label insolventic.restore-test=1 -e POSTGRES_PASSWORD="$clave" -p "127.0.0.1:$puerto:5432" "postgres:$mayor-alpine" >/dev/null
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
    inicio_restore=$SECONDS
    set +e
    salida_restore="$(pg_restore --no-owner --no-privileges -d "$DIRECT_URL" "$ARG" 2>&1; printf '\nrc_restore=%s' "$?")"
    set -e
    rc_restore="${salida_restore##*rc_restore=}"
    salida_restore="$(printf '%s' "${salida_restore%rc_restore=*}" | ocultar | tr -d '\r' | sed '/^[[:space:]]*$/d')"
    echo "pg_restore: código $rc_restore, $((SECONDS - inicio_restore)) s."
    # Los errores de pg_restore no abortan por sí solos (Neon trae objetos que
    # un Postgres local no tiene); deciden los conteos. Pero se muestran todos.
    if [[ -n "$salida_restore" ]]; then printf '%s\n' "$salida_restore" | sed 's/^/       /'; fi
    if [[ -f "$ARG.tablas" ]]; then
      echo "-- conteos por tabla"
      origen="$(tr -d '\r' < "$ARG.tablas")"
      restaurados_tabla="$(conteos_por_tabla)"
      if [[ "$restaurados_tabla" == "$origen" ]]; then
        echo "OK     las $(printf '%s\n' "$origen" | wc -l | tr -d ' ') tablas tienen las mismas filas que la base al momento del respaldo."
      else
        echo "FALLA  hay tablas con otras filas que la base al momento del respaldo (< origen, > restaurado):"
        diff <(printf '%s\n' "$origen") <(printf '%s\n' "$restaurados_tabla") | sed 's/^/       /' || true
        exit 1
      fi
    else
      echo "AVISO  el dump no tiene $(basename "$ARG").tablas al lado (es anterior a la comparación tabla por tabla): se comparan solo los conteos de referencia."
    fi
    echo "-- conteos restaurados"
    restaurados="$(conteos)"
    printf '%s\n' "$restaurados" | sed 's/^/       /'
    if [[ -f "$ARG.conteos" ]]; then
      if [[ "$restaurados" == "$(tr -d '\r' < "$ARG.conteos")" ]]; then
        echo "OK     coinciden con los de la base al momento del respaldo."
      else
        echo "FALLA  no coinciden con los de la base al momento del respaldo:"
        diff <(tr -d '\r' < "$ARG.conteos") <(printf '%s\n' "$restaurados") | sed 's/^/       /' || true
        exit 1
      fi
    else
      echo "AVISO  el dump no tiene $(basename "$ARG").conteos al lado: comparar a ojo con la sección 6 del precheck."
    fi
    echo "-- migrate status sobre lo restaurado"
    prisma migrate status || true
    ;;
  *) uso ;;
esac
echo "== fin $MODO ($ENTORNO $SHA7)"
