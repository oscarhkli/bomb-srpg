//go:build ruleguard

package gorules

import "github.com/quasilyte/go-ruleguard/dsl"

func errorTextMatching(m dsl.Matcher) {
	m.Match(
		`strings.Contains($e.Error(), $_)`,
		`$e.Error() == $_`,
		`$e.Error() != $_`,
	).
		Where(m["e"].Type.Implements("error")).
		Report("check errors with errors.Is or errors.As, never by their text")
}
