package main

import (
	"fmt"
	"os"

	"example.com/shop/internal/auth"
	"example.com/shop/internal/store"
)

type app struct {
	checker *auth.Checker
	stores  []*store.Memory
}

func New() *app {
	return &app{checker: auth.New(store.Open("cached"))} // -> cmd/server/main.go::app, internal/auth/auth.go::New, internal/store/store.go::Open
}

func (a *app) run(args []string) error {
	guard := auth.Guard(a.checker, func() { fmt.Println("ok") }) // -> internal/auth/auth.go::Guard
	guard(args[0]) // -> none
	for _, s := range a.stores {
		s.Load("x") // -> internal/store/store.go::Memory.Load
	}
	mem := store.New() // -> internal/store/store.go::New
	if v, err := mem.Load("k"); err == nil { // -> internal/store/store.go::Memory.Load
		fmt.Println(v) // -> external
	}
	c := store.Cached{Memory: mem} // -> internal/store/store.go::Cached
	c.Warm("a") // -> internal/store/store.go::Cached.Warm
	store := map[string]func(){}
	store["x"]() // -> none
	return nil
}

func main() {
	a := New() // -> cmd/server/main.go::New
	if err := a.run(os.Args[1:]); err != nil { // -> cmd/server/main.go::app.run
		os.Exit(1) // -> external
	}
}
