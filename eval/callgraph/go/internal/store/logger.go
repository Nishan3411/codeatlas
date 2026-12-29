package store

import "fmt"

type Logger struct{ prefix string }

func newLogger(prefix string) *Logger { return &Logger{prefix: prefix} } // -> internal/store/logger.go::Logger

func (l *Logger) Printf(format string, args ...any) {
	fmt.Printf(l.prefix+format, args...) // -> external
}

func (c *Cached) touch() { c.hits++ }
