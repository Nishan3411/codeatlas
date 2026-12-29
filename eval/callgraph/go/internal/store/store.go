package store

import (
	"errors"
	"fmt"
)

type Store interface {
	Load(key string) (string, error)
}

type Memory struct {
	data map[string]string
	log  *Logger
}

func New() *Memory {
	return &Memory{data: map[string]string{}, log: newLogger("mem")} // -> internal/store/store.go::Memory, internal/store/logger.go::newLogger
}

func (m *Memory) Load(key string) (string, error) {
	m.log.Printf("load %s", key) // -> internal/store/logger.go::Logger.Printf
	v, ok := m.data[key]
	if !ok {
		return "", missing(key) // -> internal/store/store.go::missing
	}
	return v, nil
}

func missing(key string) error {
	return fmt.Errorf("missing %s: %w", key, errors.New("x")) // -> external
}

type Cached struct {
	*Memory
	hits int
}

func (c *Cached) Warm(keys ...string) {
	for _, k := range keys {
		c.Load(k) // -> internal/store/store.go::Memory.Load
		c.touch() // -> internal/store/logger.go::Cached.touch
	}
}

func Open(kind string) Store {
	if kind == "cached" {
		return &Cached{Memory: New()} // -> internal/store/store.go::Cached, internal/store/store.go::New
	}
	return New() // -> internal/store/store.go::New
}
