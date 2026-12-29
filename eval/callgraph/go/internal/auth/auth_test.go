package auth

import (
	"testing"

	"example.com/shop/internal/store"
)

func TestCheck(t *testing.T) {
	c := New(store.New()) // -> internal/auth/auth.go::New, internal/store/store.go::New
	if c.Check("bob") { // -> internal/auth/auth.go::Checker.Check
		t.Fatal("unexpected") // -> external
	}
}
