//go:build unix

package main

import (
	"golang.org/x/sys/unix"
	"os"
	"os/exec"
)

func hideWindow(cmd *exec.Cmd)  {}
func claim(file *os.File) error { return unix.Flock(int(file.Fd()), unix.LOCK_EX|unix.LOCK_NB) }
