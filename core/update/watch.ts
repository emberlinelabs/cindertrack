/**
 * Stands between whoever started CinderTrack and CinderTrack itself, from the first update on: a new version that dies or hangs before it has shown
 * that it holds is ended, and the one before is started again. A terminal, launchd or systemd keep the process they know, for it is in the place of the
 * core that updated. A shell script, because it stays for as long as the core runs and takes 2 MB, where a Node takes 40.
 *
 * It reads beside itself: `start` and `back`, a command with a word on each line; `state` (`notes.ts`); `seconds`, how long a new version has. What it is
 * given after the folder are words for the first start. All of it is one function, so that nothing is read from the file any more once it runs.
 * It stays as it is on the computers of people until their next update, so a fault in it cannot be mended by the version that comes.
 */
export const watcher = String.raw`#!/bin/sh
main() {
  folder=$1
  shift
  words=$*
  CINDERTRACK_WATCHED=$$
  export CINDERTRACK_WATCHED
  exec 3<&0
  trap 'told=1; kill -TERM "$child" 2>/dev/null' TERM
  trap 'told=1; kill -HUP "$child" 2>/dev/null' HUP
  # Ctrl+C reaches the core by itself.
  trap 'told=1' INT
  what=start
  while :; do
    begin "$folder/$what" $words
    words=
    if [ "$what" = start ] && [ "$(cat "$folder/state")" = trying ] && ! holds; then
      # On a full disk this fails, and the one before is started all the same.
      echo back > "$folder/state.new" && mv -f "$folder/state.new" "$folder/state"
      what=back
      continue
    fi
    finish
    # It has written down what is to come after it.
    [ "$code" = 75 ] || exit "$code"
    what=start
  done
}

begin() {
  code=
  told=
  command=$1
  shift
  many=$#
  while IFS= read -r word; do set -- "$@" "$word"; done < "$command"
  # The words of the command come first.
  while [ "$many" -gt 0 ]; do
    word=$1
    shift
    set -- "$@" "$word"
    many=$((many - 1))
  done
  "$@" <&3 3<&- &
  child=$!
}

# Its end, however often a signal wakes us before.
finish() {
  [ -z "$code" ] || return 0
  while :; do
    wait "$child"
    code=$?
    kill -0 "$child" 2>/dev/null || break
  done
  wait "$child" 2>/dev/null
  last=$?
  [ "$last" = 127 ] || code=$last
}

holds() {
  left=$(cat "$folder/seconds")
  while [ "$left" -gt 0 ]; do
    if ! kill -0 "$child" 2>/dev/null; then
      finish
      [ "$code" = 75 ] && return 0
      # Ended by somebody, or kept from its port or its data by another program: no fault of the version, and it is tried again at the next start.
      if [ -n "$told" ] || [ "$code" = 0 ] || [ "$code" = 69 ]; then exit "$code"; fi
      return 1
    fi
    [ "$(cat "$folder/state")" = trying ] || return 0
    sleep 1
    left=$((left - 1))
  done
  kill -TERM "$child" 2>/dev/null
  for _ in 1 2 3 4 5; do kill -0 "$child" 2>/dev/null && sleep 1; done
  kill -KILL "$child" 2>/dev/null
  finish
  return 1
}

main "$@"
exit
`;
