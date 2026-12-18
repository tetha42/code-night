package service

import (
	"context"
	"errors"
	"net"
	"net/http"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/trace"
)

const shutdownGrace = 3 * time.Second

// Serve listens on ln until ctx is cancelled, then shuts down gracefully
// (in-flight requests get a short grace period). It blocks.
func (s *Service) Serve(ctx context.Context, ln net.Listener) error {
	s.Prepare()
	srv := &http.Server{
		Handler:           s.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	port := 0
	if addr, ok := ln.Addr().(*net.TCPAddr); ok {
		port = addr.Port
	}
	failed := make(chan error, 1)
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			failed <- err
		}
	}()
	s.StartWarmUp(ctx, port)
	select {
	case err := <-failed:
		s.Close()
		return err
	case <-ctx.Done():
	}
	s.Log.Event("kapaniyor", trace.Fields{"sinyal": "SIGTERM"})
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
	defer cancel()
	s.Close()
	return srv.Shutdown(shutdownCtx)
}
