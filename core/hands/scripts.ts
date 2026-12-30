/**
 * What is run on another computer that has nothing of ours: plain `sh` (dash, bash 3.2 and busybox are tried), with the small programs every system has. Each script is
 * constant: names, commands and texts come in over its input (`take`), never as a part of it. No single quote may stand in one (`lineFor`).
 */

const raw = String.raw;

/** How a script ends when it did nothing. Zero is done, and anything else is what one of its programs said. */
export const codes = {
  outside: 33, missing: 34, folder: 35, denied: 36, 'no-file': 37, changed: 38, exists: 39, broken: 40, linked: 41, 'no-project': 42, 'too-large': 43, 'no-sum': 44, theirs: 45, 'no-folder': 46, pattern: 47, 'no-repository': 48,
} as const;
export type Why = keyof typeof codes;

/** What stands between two entries of an environment, as `printf` writes it. */
const apart = '037';
export const between = String.fromCharCode(Number.parseInt(apart, 8));

/** `take x`: the next line of what is said to the script, as it was before `asLine`. Most need no other process for that. */
const take = raw`
take() { IFS= read -r its || :; case $its in *\\*) its=$(printf %b. "$its"); its=${"${its%.}"} ;; esac; eval "$1=\$its"; }
`;

/**
 * `enter`: into the project, `root` its real place. `follow <path>`: into the folder where it really lies, links followed as the system does it; then `place` is all of the
 * way, and `name` its last part, empty for a folder. False: a folder on the way is not there. `inside`: it lies in the project, or is the one place the person agreed to.
 */
const ways = raw`
unset CDPATH
here() { its=$(pwd -P; echo .); its=${"${its%??}"}; [ "$its" = / ] && its=; eval "$1=\$its"; }
enter() { cd -P -- "$root" 2>/dev/null || exit ${codes['no-project']}; here root; }
follow() {
  way=$1 turns=0
  while :; do
    case $way in /*) ;; *) way=./$way ;; esac
    while :; do case $way in ?*/) way=${"${way%/}"} ;; *) break ;; esac; done
    if [ -d "$way" ]; then
      cd -P -- "$way" 2>/dev/null || exit ${codes.denied}
      name=; here place; place=${"${place:-/}"}
      return 0
    fi
    folder=${"${way%/*}"} name=${"${way##*/}"}
    cd -P -- "${"${folder:-/}"}" 2>/dev/null || return 1
    here place; place=$place/$name
    [ -L "./$name" ] || return 0
    turns=$((turns + 1)); [ "$turns" -lt 40 ] || return 1
    way=$(readlink "./$name"; echo .); way=${"${way%??}"}
  done
}
inside() {
  case $place/ in "$root"/*) return 0 ;; esac
  [ "$place" = "$agreed" ] && return 0
  tell; exit ${codes.outside}
}
tell() { printf "ct-is %s %s %s\nct-end\n" "${"${size:-0}"}" "${"${time:-0}"}" "$place" >&2; }
sum() { { sha256sum || shasum -a 256 || openssl dgst -sha256 -r; } <"$1" 2>/dev/null | cut -c 1-64; }
`;

/** root, path, agreed, most → the file. */
export const read = raw`${take}${ways}
take root; take path; take agreed; take most
enter
follow "$path" || exit ${codes.missing}
inside
[ -n "$name" ] || exit ${codes.folder}
[ -e "./$name" ] || exit ${codes.missing}
[ -f "./$name" ] || exit ${codes['no-file']}
[ -r "./$name" ] || exit ${codes.denied}
size=$(($(wc -c <"./$name")))
time=$(stat -c %Y "./$name" 2>/dev/null || stat -f %m "./$name" 2>/dev/null)
tell
[ "$size" -le "$most" ] || exit ${codes['too-large']}
exec cat "./$name"
`;

/**
 * root, path, agreed, the sum of what is there now (empty: nothing may be), the sum of what comes, its length; then all of it. It is taken in whole before anything is touched, and
 * then takes the place of the old one in one step. The copy beside it brings the mode and what else the system keeps of a file.
 */
export const write = raw`${take}${ways}
LC_ALL=C; export LC_ALL
take root; take path; take agreed; take was; take sum; take length
new=$(cat; echo .); new=${"${new%.}"}
[ "${"${#new}"}" = "$length" ] || exit ${codes.broken}
enter
if ! follow "$path"; then
  [ -z "$was" ] || exit ${codes.changed}
  # Folders on the way are not there yet. What they would be called is all that is known of them, so none may lead back up.
  rest= way=$folder
  while [ ! -d "$way" ]; do
    [ -e "$way" ] || [ -L "$way" ] && exit ${codes.missing}
    rest=/${"${way##*/}"}$rest
    case $way in */*) way=${"${way%/*}"} ;; *) way=. ;; esac
    way=${"${way:-/}"}
  done
  cd -P -- "$way" || exit ${codes.denied}
  here place
  case $rest/ in */../* | */./*) place=$place$rest; tell; exit ${codes.outside} ;; esac
  place=$place$rest/$name
  inside
  mkdir -p ".$rest" && cd -P -- ".$rest" || exit ${codes.denied}
fi
inside
[ -n "$name" ] || exit ${codes.folder}
fresh=./.cindertrack-$$
trap "rm -f $fresh" EXIT
trap "exit 1" HUP INT TERM PIPE
if [ -z "$was" ]; then
  [ -e "./$name" ] || [ -L "./$name" ] && exit ${codes.exists}
  (set -C; printf %s "$new" >"$fresh") || exit ${codes.denied}
  [ "$(sum "$fresh")" = "$sum" ] || exit ${codes['no-sum']}
  # A second name does not take the place of a file that came in this moment.
  if ! ln "$fresh" "./$name" 2>/dev/null; then
    [ -e "./$name" ] || [ -L "./$name" ] && exit ${codes.exists}
    mv -f "$fresh" "./$name" || exit ${codes.denied}
  fi
else
  [ -f "./$name" ] || exit ${codes.changed}
  [ -w "./$name" ] || exit ${codes.denied}
  [ -O "./$name" ] || [ "$(id -u)" = 0 ] || exit ${codes.theirs}
  set -- $(ls -ld "./$name")
  [ "$2" = 1 ] || exit ${codes.linked}
  cp -p "./$name" "$fresh" && printf %s "$new" >"$fresh" || exit ${codes.denied}
  [ "$(sum "$fresh")" = "$sum" ] || exit ${codes['no-sum']}
  [ "$(sum "./$name")" = "$was" ] || exit ${codes.changed}
  mv -f "$fresh" "./$name" || exit ${codes.denied}
fi
tell
`;

/**
 * `its`: the numbers of all that belongs to the command: what lies below the wrapper (`base`), what is in its group (`group`), and what was seen before (`seen`), whose parent may be
 * gone by now. Not the wrapper, not who started it, and not the watcher (`watch`) with what it runs itself.
 */
const its = raw`
all() { ps -A -o pid= -o ppid= -o pgid= 2>/dev/null || awk "{ pid = \$1; sub(/^.*\\) /, \"\"); print pid, \$2, \$3 }" /proc/[0-9]*/stat 2>/dev/null; }
its() {
  all | awk -v base="$base" -v top="$PPID" -v watch="$watch" -v group="$group" -v seen=" $seen " "
    { up[\$1] = \$2; of[\$1] = \$3 }
    END {
      for (one in up) {
        ours = of[one] == group || index(seen, \" \" one \" \"); own = 0; n = 0
        for (at = one; at in up && n < 200; at = up[at]) { n++; if (at == watch) own = 1; if (at == base) { ours = 1; break } }
        if (ours && !own && one != base && one != top) print one
      }
    }"
}
# Its group is ours alone where the wrapper, or the shell that was started for it, leads it.
groupOf() { all | awk -v base="$base" -v top="$PPID" "\$1 == base && (\$3 == base || \$3 == top) { print \$3 }"; }
`;

/**
 * root, folder, agreed, shell, the environment with a sign of its own between two entries, the command. Its input stays open: when that ends, the command ends with all it started, whether somebody
 * pressed Stop or the line broke. What the command says comes over the output; its code over the other stream, which it does not have itself.
 */
export const command = raw`${take}${ways}${its}
take root; take in; take agreed; take shell; take environment; take command
# All at once: an entry at a time takes a fifth of a second.
set -f; IFS=$(printf "\\${apart}"); set -- $environment; set +f; unset IFS
enter
follow "$in" || exit ${codes.missing}
[ -z "$name" ] || [ -e "./$name" ] || exit ${codes.missing}
inside
[ -z "$name" ] || exit ${codes['no-folder']}
exec 3<&0
base=$$
(
  while IFS= read -r its; do :; done
  trap "" TERM HUP PIPE
  watch=$(exec sh -c "echo \$PPID") seen=
  group=$(groupOf); group=${"${group:-none}"}
  for how in TERM CONT TERM KILL; do
    seen=$(echo $(its))
    [ -z "$seen" ] || kill -$how $seen 2>/dev/null
    sleep 1
  done
  # It may not have begun with the command yet when all this was over.
  kill -KILL "$base" 2>/dev/null
) <&3 >/dev/null 2>&1 &
watcher=$!
env -i "$@" "$shell" -c "$command" 2>&1 </dev/null 3<&-
code=$?
kill "$watcher" 2>/dev/null
printf "ct-over %s\n" "$code" >&2
`;

/** Nothing → what this computer is, a line for each thing. */
export const system = raw`
printf "ct-system %s\n" "$(uname -s)"
printf "ct-machine %s\n" "$(uname -m)"
printf "ct-called %s\n" "$(sed -n "s/^PRETTY_NAME=//p" /etc/os-release 2>/dev/null | tr -d \\042 | head -n 1)"
printf "ct-mac %s\n" "$(sw_vers -productVersion 2>/dev/null)"
printf "ct-home %s\n" "$HOME"
printf "ct-bash %s\n" "$(command -v bash)"
printf "ct-git %s\n" "$(git --version 2>/dev/null)"
`;

/** How the person's shell is started → the environment it has then, between two marks, for what the person has it say at its start comes too. */
export const environment = raw`${take}
take how
exec "${"${SHELL:-/bin/sh}"}" "$how" "exec sh -c \"printf ct-begin; env -0 2>/dev/null || env; printf ct-end\"" </dev/null 2>/dev/null
`;

/**
 * root, path, agreed → what lies in this folder. For each: a letter, its name, a zero byte. `d` a folder, `g` one with a repository, `x` one that is closed to the person, `f` a file, `o`
 * anything else. Large for a link that leads to such a thing in the project; `L` for any other link. Behind a link stands where it leads, and one more zero byte.
 */
export const list = raw`${take}${ways}
take root; take path; take agreed
enter
follow "$path" || exit ${codes.missing}
[ -z "$name" ] || [ -e "./$name" ] || exit ${codes.missing}
inside
[ -z "$name" ] || exit ${codes['no-folder']}
[ -r . ] || exit ${codes.denied}
tell
kind() {
  if [ -d "$1" ]; then
    if [ ! -r "$1" ] || [ ! -x "$1" ]; then echo x; elif [ -e "$1/.git" ]; then echo g; else echo d; fi
  elif [ -f "$1" ]; then echo f; else echo o; fi
}
for one in ./* ./.[!.]* ./..?*; do
  if [ -L "$one" ]; then
    if [ -e "$one" ] && (follow "$one" && case $place/ in "$root"/*) ;; *) false ;; esac); then its=$(kind "$one" | tr dgxfo DGXFO); else its=L; fi
    printf "%s%s\\0%s\\0" "$its" "${"${one#./}"}" "$(readlink "$one")"
  elif [ -d "$one" ]; then
    if [ ! -r "$one" ] || [ ! -x "$one" ]; then its=x; elif [ -e "$one/.git" ]; then its=g; else its=d; fi
    printf "%s%s\\0" "$its" "${"${one#./}"}"
  elif [ -f "$one" ]; then printf "f%s\\0" "${"${one#./}"}"
  elif [ -e "$one" ]; then printf "o%s\\0" "${"${one#./}"}"
  fi
done
exit 0
`;

/**
 * `git "$@" …` then only looks: nothing that this repository names in its settings or hooks is started, nothing is fetched and nothing written. What the person has set for all theirs
 * stays. False: there is no Git, or this is in no repository of it, or in one whose files lie elsewhere.
 */
const quiet = raw`
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_EXTERNAL_DIFF GIT_CONFIG_PARAMETERS
export GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_NO_LAZY_FETCH=1 LC_ALL=C
off() { git config --includes --local --name-only --get-regexp "^(filter\..*\.(clean|smudge|process|required)|diff\..*\.(command|textconv)|diff\.external)\$" 2>/dev/null; }
isRepository() {
  top=$(git -c core.fsmonitor=false rev-parse --show-toplevel 2>/dev/null) && [ -n "$top" ] || return 1
  here its; case ${"${its:-/}"}/ in "${"${top%/}"}"/*) ;; *) return 1 ;; esac
}
set -f; IFS="
"
set --
for key in $(off); do set -- "$@" -c "$key="; done
set +f; unset IFS
set -- --no-pager -c core.quotepath=off -c core.fsmonitor=false -c core.hooksPath=/dev/null -c protocol.allow=never "$@"
`;
/** Folders nobody searches. Where a repository says what it ignores, that counts instead. */
const skipped = ['.git', '.hg', '.svn', 'node_modules', '.venv', 'venv', '__pycache__', '.cache', '.next', '.gradle', 'dist', 'build', 'target'];
const prune = `\\( ${skipped.map((name) => `-name ${name}`).join(' -o ')} \\) -prune -o`;

/** root, folder, agreed → the names of all files below it, each with a zero byte behind it. */
export const names = raw`${take}${ways}
take root; take path; take agreed
enter
follow "$path" || exit ${codes.missing}
[ -z "$name" ] || [ -e "./$name" ] || exit ${codes.missing}
inside
[ -z "$name" ] || exit ${codes['no-folder']}
tell
${quiet}
if isRepository; then exec git "$@" ls-files -z --cached --others --exclude-standard; fi
exec find . ${prune} -type f -print0
`;

/** root, folder or file, agreed, what to look for, "i" to take large and small letters for the same, a pattern for names (empty: all), how many lines → `name:line:text`, and as its size whether it is a file. */
export const texts = raw`${take}${ways}
take root; take path; take agreed; take text; take case; take files; take most
echo | grep -E -e "$text" >/dev/null; [ $? -lt 2 ] || exit ${codes.pattern}
enter
follow "$path" || exit ${codes.missing}
[ -z "$name" ] || [ -e "./$name" ] || exit ${codes.missing}
inside
size=${"${name:+1}"}
tell
${quiet}
look() {
  if [ -n "$name" ]; then grep $case -nHE -e "$text" "./$name"
  elif isRepository; then
    case $files in "") set -- "$@" grep $case -nIE --untracked --no-color -e "$text" ;; */*) set -- "$@" grep $case -nIE --untracked --no-color -e "$text" -- ":(glob)$files" ;; *) set -- "$@" grep $case -nIE --untracked --no-color -e "$text" -- ":(glob)**/$files" ;; esac
    git "$@"
  else
    echo | grep -I . >/dev/null 2>&1; [ $? = 2 ] || case=$case\ -I
    case $files in "") set -- ;; */*) set -- -path "./$files" ;; *) set -- -name "$files" ;; esac
    find . ${prune} -type f "$@" -print0 | xargs -0 grep $case -nHE -e "$text" --
  fi
}
look "$@" | head -n "$most" | cut -c 1-500
`;

const splitBy = raw`set -f; IFS=$(printf "\\${apart}")`;
const seenBy = `diff -M -U3 --inter-hunk-context=0 --no-color --no-ext-diff --no-textconv --no-relative --submodule=short --ignore-submodules=dirty --src-prefix=a/ --dst-prefix=b/ -O/dev/null`;
/** What all below asks of the repository first. `from`: the last commit, or nothing at all before the first. */
const repository = raw`
isRepository || exit ${codes['no-repository']}
head=$(git "$@" rev-parse -q --verify "HEAD^{commit}")
from=${"${head:-$(git \"$@\" hash-object -t tree /dev/null)}"}
`;

/** root → the top of the repository it lies in. */
export const topOf = raw`${take}${ways}
take root
enter
${quiet}
isRepository || exit ${codes['no-repository']}
printf %s "$top"
`;

/** root, a mark → what this folder is, how its files stand, and what is different from the last commit; the mark between zero bytes stands between them. */
export const changes = raw`${take}${ways}
take root; take mark
enter
${quiet}${repository}
own=$(git "$@" rev-parse --absolute-git-dir) busy=
for one in MERGE_HEAD:merge CHERRY_PICK_HEAD:cherry-pick REVERT_HEAD:revert rebase-merge:rebase rebase-apply:rebase; do
  [ -e "$own/${"${one%:*}"}" ] && busy=${"${busy:-${one#*:}}"}
done
printf "%s\\0" "$top" "$(git "$@" rev-parse --show-prefix)" "$head" "$(git "$@" symbolic-ref -q HEAD)" "$busy" "$from" "$mark"
git "$@" status --porcelain=v2 -z --untracked-files=all --no-renames --ignore-submodules=dirty -- . || exit 1
printf "%s\\0" "$mark"
git "$@" ${seenBy} --raw --no-abbrev --numstat -z "$from" -- .
`;

/** root, names, those of them that are new, how large one may be that is counted → size and time of each, then what each new one adds. All names from the top of the repository. */
export const counts = raw`${take}${ways}
take root; take names; take fresh; take most
enter
${quiet}
isRepository || exit ${codes['no-repository']}
cd -P -- "$top" || exit ${codes.denied}
(
  ${splitBy}; set -- $names; unset IFS
  if stat -c %s . >/dev/null 2>&1; then stat -c "%s.%Y %n" -- "$@"; else stat -f "%z.%m %N" -- "$@"; fi
) 2>/dev/null
printf "\\0"
${splitBy}
for one in $fresh; do
  unset IFS
  [ -f "./$one" ] && [ ! -L "./$one" ] && [ "$(wc -c <"./$one")" -le "$most" ] || continue
  git "$@" diff --no-index --no-ext-diff --no-textconv --numstat -z -- /dev/null "./$one"
done
exit 0
`;

/** root, a file, its old name if it has another now → the difference of this file from the last commit. Both names from the top of the repository. */
export const difference = raw`${take}${ways}
take root; take path; take old
enter
${quiet}${repository}
cd -P -- "$top" || exit ${codes.denied}
if [ -n "$(git "$@" ls-files -- ":(top,literal)$path")" ] || [ ! -e "./$path" ]; then
  set -- "$@" ${seenBy} "$from" -- ":(top,literal)$path"
  [ -z "$old" ] || set -- "$@" ":(top,literal)$old"
  exec git "$@"
fi
git "$@" diff --no-index -U3 --no-color --no-ext-diff --no-textconv --src-prefix=a/ --dst-prefix=b/ -- /dev/null "./$path"
[ $? -lt 2 ]
`;

/** root, a file by its name from the top of the repository, how large it may be → it as it was in the last commit. */
export const before = raw`${take}${ways}
take root; take path; take most
enter
${quiet}${repository}
size=$(git "$@" cat-file -s "$from:$path" 2>/dev/null) || exit ${codes.missing}
[ "$size" -le "$most" ] || exit ${codes['too-large']}
exec git "$@" cat-file blob "$from:$path"
`;

const octal = (text: string) => [...Buffer.from(text)].map((byte) => `\\${byte.toString(8).padStart(3, '0')}`).join('');
/**
 * What a terminal begins with: the person's own shell in this folder, and before it a line that is run there. Nothing can be handed to it but by the line that starts it, so the folder
 * and the line stand in it as the numbers of their bytes, which no shell takes for anything else.
 */
export const terminal = (folder: string, line = ''): string => raw`
folder=$(printf "${octal(folder)}."); line=$(printf "${octal(line)}.")
cd -- "${"${folder%.}"}"
line=${"${line%.}"} shell=${"${SHELL:-/bin/sh}"}
[ -z "$line" ] || { printf "%s\n" "$line"; "$shell" -lic "$line"; }
exec "$shell" -l
`;
