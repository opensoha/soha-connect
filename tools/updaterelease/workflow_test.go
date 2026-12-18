package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"go.yaml.in/yaml/v3"
)

type releaseJob struct {
	Environment      string
	If               string
	Env, Permissions map[string]string
	Concurrency      struct{ Group string }
	Steps            []struct {
		Name, If, Run string
		Env           map[string]string
	}
}

func readReleaseJobs(t *testing.T) map[string]releaseJob {
	t.Helper()
	raw, err := os.ReadFile("../../.github/workflows/release.yml")
	if err != nil {
		t.Fatal(err)
	}
	var workflow struct{ Jobs map[string]releaseJob }
	if err := yaml.Unmarshal(raw, &workflow); err != nil {
		t.Fatal(err)
	}
	return workflow.Jobs
}

func TestReleaseSigningBoundary(t *testing.T) {
	jobs := readReleaseJobs(t)
	const stable = "needs.prepare.outputs.channel == 'stable'"
	for _, name := range []string{"windows", "macos", "linux", "assemble"} {
		if !strings.Contains(jobs[name].Environment, stable+" && 'soha-connect-stable' || 'soha-connect-test'") {
			t.Errorf("release environment is not isolated for %s", name)
		}
	}
	var prepare string
	for name, job := range jobs {
		if job.Permissions["contents"] == "write" && job.If != stable {
			t.Errorf("%s can write outside stable releases", name)
		}
		for key, value := range job.Env {
			if strings.Contains(value, "secrets.") && !strings.Contains(value, "_PUBLIC_KEY_") {
				t.Errorf("%s exposes %s to the whole job", name, key)
			}
		}
		for _, step := range job.Steps {
			if name == "prepare" {
				prepare += step.Run
			}
			for key, value := range step.Env {
				if !strings.Contains(value, "secrets.") {
					continue
				}
				if name == "prepare" {
					t.Errorf("prepare has access to %s", key)
				}
				if key == "TEST_PRIVATE_KEY" {
					if !strings.Contains(value, "channel == 'test' && secrets.SOHA_TEST_") {
						t.Error("test key is not isolated")
					}
				} else if step.If != stable && !strings.Contains(value, stable+" && secrets.") {
					t.Errorf("%s is available outside stable releases", key)
				}
			}
		}
	}
	build := strings.Index(prepare, "npm run build")
	if build < 0 || strings.Index(prepare, "go test ./...") < build || !strings.Contains(prepare, "libwebkitgtk-6.0-dev") {
		t.Error("prepare must install desktop dependencies and build frontend before Go tests")
	}
	if group := jobs["publish"].Concurrency.Group; group == "" || strings.Contains(group, "$") {
		t.Error("publish must serialize all stable versions")
	}
}

// Exercise the actual workflow shell with isolated release state and no GitHub token.
func TestReleaseWorkflowGates(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("release gates run on Ubuntu")
	}
	jobs := readReleaseJobs(t)
	tmp := t.TempDir()
	const gh = `#!/bin/bash
set -eu
case "$1 $2" in
  "api "*)
    [[ "$LATEST" != error ]] || exit 1
    if [[ -e "$EDIT" ]]; then echo "$TAG"; else echo "$LATEST"; fi ;;
  "release view")
    if [[ -e "$EDIT" ]]; then printf 'false\tfalse\n'; else echo true; fi ;;
  "release edit") touch "$EDIT" ;;
  *) exit 2 ;;
esac
`
	if err := os.WriteFile(filepath.Join(tmp, "gh"), []byte(gh), 0700); err != nil {
		t.Fatal(err)
	}
	run := func(t *testing.T, job, name string, ok bool, env ...string) {
		t.Helper()
		for _, step := range jobs[job].Steps {
			if step.Name != name {
				continue
			}
			cmd := exec.Command("bash", "-c", step.Run)
			cmd.Dir = "../.."
			cmd.Env = append([]string{"PATH=" + tmp + ":" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"), "GOWORK=off",
				"GITHUB_REPOSITORY=test/repo", "GITHUB_REF_TYPE=tag", "GITHUB_REF_NAME=v0.2.0", "TAG=v0.2.0", "VERSION=0.2.0"}, env...)
			if out, err := cmd.CombinedOutput(); (err == nil) != ok {
				t.Fatalf("%s: %v %s", name, err, out)
			}
			return
		}
		t.Fatalf("missing %s", name)
	}
	for _, c := range []struct{ event, input, channel string }{
		{"push", "", "stable"}, {"workflow_dispatch", "0.2.0-test.3", "test"}, {"workflow_dispatch", "0.2.0", ""},
	} {
		t.Run(c.event+c.input, func(t *testing.T) {
			file := filepath.Join(t.TempDir(), "outputs")
			run(t, "prepare", "Resolve and validate release input", c.channel != "", "GITHUB_EVENT_NAME="+c.event, "INPUT_VERSION="+c.input, "GITHUB_OUTPUT="+file)
			if result, err := os.ReadFile(file); c.channel != "" && (err != nil || !strings.Contains(string(result), "channel="+c.channel+"\n")) {
				t.Fatalf("unexpected channel %s", result)
			}
		})
	}
	for _, latest := range []string{"", "v0.1.99", "v0.2.0", "v0.10.0", "error"} {
		t.Run("latest="+latest, func(t *testing.T) {
			edit := filepath.Join(t.TempDir(), "published")
			ok := latest == "" || latest == "v0.1.99"
			run(t, "publish", "Publish only after every gate passes", ok, "LATEST="+latest, "EDIT="+edit)
			if _, err := os.Stat(edit); (err == nil) != ok {
				t.Fatalf("unexpected edit with latest %q", latest)
			}
		})
	}
}
