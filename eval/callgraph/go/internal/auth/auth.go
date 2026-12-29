package auth

import (
	"strings"

	st "example.com/shop/internal/store"
)

type Checker struct {
	Store st.Store
	hook  func(string) bool
}

func New(s st.Store) *Checker {
	return &Checker{Store: s, hook: allow} // -> internal/auth/auth.go::Checker
}

func allow(user string) bool { return strings.HasPrefix(user, "a") } // -> external

func (c *Checker) Check(user string) bool {
	if _, err := c.Store.Load(user); err != nil { // -> internal/store/store.go::Store.Load | internal/store/store.go::Memory.Load
		return false
	}
	return c.hook(user) // -> internal/auth/auth.go::allow
}

func missing(user string) bool { return user == "" }

func Guard(c *Checker, next func()) func(string) {
	return func(user string) {
		if missing(user) { // -> internal/auth/auth.go::missing
			return
		}
		if c.Check(user) { // -> internal/auth/auth.go::Checker.Check
			next() // -> none
		}
	}
}
