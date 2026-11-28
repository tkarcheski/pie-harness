# Distribution instructions

Keep this distribution usable on its own.

- Use ASD-STE100 Simplified Technical English (STE) for technical documentation. Give each step one instruction. Keep commands and interface labels exact. Check the writing rules and the dictionary before publication. [ASD-STE100 Issue 9](https://www.asd-ste100.org/assets/files/ASD-STE100_ISSUE9.pdf)
- Use synthetic data in examples and tests. Disable external connectors or run them in simulation.
- Keep production credentials and private imports outside this tree.
- Run hosted CI against this distribution on public runners. Keep private sources and home nodes outside that workflow.
- Run the standalone tests. Document which features work, which tests passed and which features still require implementation or verification.
