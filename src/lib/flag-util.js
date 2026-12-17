/*
  Shared flag-validation helpers for commands.

  These exist so a wrong invocation produces an actionable error instead of a
  generic one. For example, `wallet-balance bogus-wallet` (a positional
  argument instead of `-n`) should tell the caller the exact command to run.
*/

// Build the error thrown when a command that needs a wallet name did not get
// one via `-n`. When the caller passed a bare positional argument, it was
// almost certainly meant to be the wallet name, so the message shows the
// corrected command. Otherwise the original message is preserved.
export function walletNameError (commandName, command = {}) {
  const args = command && Array.isArray(command.args) ? command.args : []
  const positional = args.find(
    arg => typeof arg === 'string' && arg !== '' && !arg.startsWith('-')
  )

  if (positional && commandName) {
    return new Error(
      `No wallet name provided via -n. Did you mean: node file-stage.js ${commandName} -n ${positional} ?`
    )
  }

  return new Error('You must specify a wallet name with the -n flag.')
}
